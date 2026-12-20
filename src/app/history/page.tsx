'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Calendar, Search, Sparkles, Plus, Pencil, Trash2 } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import AnnualReview from '@/components/AnnualReview'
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

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

export default function HistoryPage() {
  const [tab, setTab] = useState<'recap' | 'ledger'>('recap')
  const [txns, setTxns] = useState<Txn[]>(() => cachedValue<Txn[]>('/api/data') ?? [])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [yearFilter, setYearFilter] = useState('2026')
  const [editTx, setEditTx] = useState<Txn | null>(null)
  const [isDecCloseout, setIsDecCloseout] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()

  const load = useCallback(async () => {
    const d = await getJSON('/api/data').catch(() => [])
    if (Array.isArray(d)) setTxns(d.map((t: any) => ({ ...t, amount: Number(t.amount) })))
    setLoading(false)
  }, [])

  useEffect(() => {
    setIsDecCloseout(today() <= HISTORY_CUTOVER_DATE)
    load()
    window.addEventListener('transaction-added', load)
    return () => window.removeEventListener('transaction-added', load)
  }, [load])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    return txns
      .filter((t) => (yearFilter === 'all' ? true : t.date.startsWith(yearFilter)))
      .filter((t) => !term || `${t.description || ''} ${t.category || ''}`.toLowerCase().includes(term))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }, [txns, q, yearFilter])

  const deleteTxn = (t: Txn) => {
    confirm({
      title: 'Delete transaction?',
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
        <header className="top">
          <NotificationBell />
          <PagePill current="history" />
          <HeaderNav current="history" />
        </header>

        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18 }}>
          <div className="liquid-seg" role="tablist" aria-label="History & AI views">
            <button className={tab === 'recap' ? 'active' : ''} onClick={() => setTab('recap')}>
              <Calendar size={15} /> Annual Recap
            </button>
            <button className={tab === 'ledger' ? 'active' : ''} onClick={() => setTab('ledger')}>
              <Search size={15} /> 2024–2026 Ledger
            </button>
          </div>
        </div>

        {/* AI CFO Card */}
        <div className="liquid-card" style={{ marginBottom: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 'var(--fs-md)' }}>
              <Sparkles size={16} color="var(--accent)" /> Allocation-Aware AI CFO
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', marginTop: 3 }}>
              Ask about your next payday split, May 2027 debt-free ETA, Noah’s RESP cap, or any past 2024–2026 bill.
            </div>
          </div>
          <button className="liquid-cta" onClick={() => window.dispatchEvent(new CustomEvent('open-ai-chat'))}>
            <Sparkles size={15} /> Ask AI
          </button>
        </div>

        {tab === 'recap' && (
          <AnnualReview txns={txns} />
        )}

        {tab === 'ledger' && (
          <div className="card" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <span className="hdr-label">Historical Archive (Frozen Dec 31, 2026)</span>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 2 }}>
                  {filtered.length.toLocaleString()} record{filtered.length !== 1 ? 's' : ''} shown · powers 2026 benchmarks &amp; debt history
                </div>
              </div>
              {isDecCloseout && (
                <button
                  className="chip"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'inherit' }}
                  onClick={() => window.dispatchEvent(new CustomEvent('open-add-transaction'))}
                >
                  <Plus size={14} /> Log Dec 2026 item
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search merchant, bill, category…"
                style={{
                  flex: 1,
                  minWidth: 180,
                  height: 40,
                  padding: '0 12px',
                  borderRadius: 'var(--radius-pill)',
                  border: '1px solid var(--border)',
                  background: 'var(--kpi-bg)',
                  color: 'var(--text-primary)',
                  fontSize: 'var(--fs-sm)',
                  fontFamily: 'inherit',
                }}
              />
              <div className="liquid-seg">
                {['2026', '2025', '2024', 'all'].map((y) => (
                  <button key={y} className={yearFilter === y ? 'active' : ''} onClick={() => setYearFilter(y)}>
                    {y === 'all' ? 'All' : y}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="skel skel-row" />
            ) : filtered.length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>
                No matching historical entries.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 0 }}>
                {filtered.slice(0, 120).map((t) => (
                  <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: '1px solid var(--border)', fontSize: 'var(--fs-sm)' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.description || t.category || 'Entry'}
                      </div>
                      <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                        {t.date} · {t.category || t.type}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <b style={{ color: t.type === 'income' ? 'var(--income)' : t.type === 'savings' ? 'var(--savings)' : 'var(--text-primary)' }}>
                        {t.type === 'income' ? '+' : '−'}{money(t.amount)}
                      </b>
                      <button onClick={() => setEditTx(t)} aria-label="Edit entry" style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: 'var(--text-muted)' }}>
                        <Pencil size={13} />
                      </button>
                      <button onClick={() => deleteTxn(t)} aria-label="Delete entry" style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: 'var(--text-muted)' }}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                {filtered.length > 120 && (
                  <div style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', paddingTop: 10 }}>
                    Showing first 120 of {filtered.length} entries — narrow with search or year filter.
                  </div>
                )}
              </div>
            )}
          </div>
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
