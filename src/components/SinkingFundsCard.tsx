'use client'

import { useCallback, useEffect, useState } from 'react'
import { Pencil, PiggyBank, Plus, Minus, Trash2, ChevronDown } from 'lucide-react'
import { getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { useConfirm, useToast } from './Feedback'

interface ReserveEntry {
  id: string
  entry_date: string
  kind: 'add' | 'spend'
  amount: number
  note: string | null
  from_payday: boolean
}

interface SinkingFund {
  id: string
  name: string
  target_amount: number
  starting_balance: number
  save_category: string | null
  spend_category: string | null
  since_date: string
  saved: number
  spent: number
  savedThisMonth: number
  spentThisMonth: number
  balance: number
  entries?: ReserveEntry[]
}

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

const inp: React.CSSProperties = {
  height: 40,
  padding: '0 10px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--border)',
  background: 'var(--surface-1)',
  color: 'var(--text-primary)',
  fontSize: 'var(--fs-base)',
  width: '100%',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
}

export default function SinkingFundsCard() {
  const [funds, setFunds] = useState<SinkingFund[]>([])
  const [totalBalance, setTotalBalance] = useState(0)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<'new' | string | null>(null)
  const [entryForm, setEntryForm] = useState<{ fundId: string; kind: 'add' | 'spend' } | null>(null)
  const [entryAmt, setEntryAmt] = useState('')
  const [entryNote, setEntryNote] = useState('')
  const [entryDate, setEntryDate] = useState(today())
  const [openHistory, setOpenHistory] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()

  const load = useCallback(async () => {
    const d = await getJSON('/api/sinking-funds').catch(() => null)
    if (d && !d.error) {
      setFunds(d.funds || [])
      setTotalBalance(Number(d.totalBalance) || 0)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('transaction-added', load)
    window.addEventListener('allocation-updated', load)
    return () => {
      window.removeEventListener('transaction-added', load)
      window.removeEventListener('allocation-updated', load)
    }
  }, [load])

  const saveFund = async (payload: Partial<SinkingFund>, isNew: boolean) => {
    setBusy(true)
    try {
      const res = await fetch('/api/sinking-funds', {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        toast((await res.json().catch(() => ({}))).error || 'Could not save reserve.')
        return false
      }
      setEditing(null)
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      return true
    } finally {
      setBusy(false)
    }
  }

  const submitEntry = async () => {
    if (!entryForm) return
    const amt = parseFloat(entryAmt)
    if (!(amt > 0)) { toast('Enter a positive amount.'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_reserve_entry',
          fund_id: entryForm.fundId,
          kind: entryForm.kind,
          amount: amt,
          note: entryNote.trim() || null,
          entry_date: entryDate,
        }),
      })
      if (!res.ok) {
        toast((await res.json().catch(() => ({}))).error || 'Could not save entry.')
        return
      }
      toast(entryForm.kind === 'add' ? `Added ${money(amt)} to reserve.` : `Recorded ${money(amt)} reserve draw.`)
      setEntryForm(null)
      setEntryAmt('')
      setEntryNote('')
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally {
      setBusy(false)
    }
  }

  const deleteEntry = (entryId: string) => {
    confirm({
      title: 'Delete reserve entry?',
      message: 'This immediately updates the reserve balance.',
      run: async () => {
        const res = await fetch('/api/allocations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_reserve_entry', id: entryId }),
        })
        if (!res.ok) { toast('Could not delete entry.'); return }
        await load()
        window.dispatchEvent(new CustomEvent('allocation-updated'))
      },
    })
  }

  const deleteFund = (f: SinkingFund) => {
    confirm({
      title: `Delete “${f.name}”?`,
      message: 'Only this reserve bucket and its manual entries will be removed.',
      run: async () => {
        const res = await fetch(`/api/sinking-funds?id=${f.id}`, { method: 'DELETE' })
        if (!res.ok) { toast('Could not delete.'); return }
        setEditing(null)
        await load()
        window.dispatchEvent(new CustomEvent('allocation-updated'))
      },
    })
  }

  return (
    <div className="liquid-card">
      {confirmNode}{toastNode}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <div>
          <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <PiggyBank size={14} /> Reserves &amp; Sinking Funds
          </span>
          {funds.length > 0 && (
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 3 }}>
              <b style={{ color: totalBalance < 0 ? 'var(--expense)' : 'var(--income)' }}>{money(totalBalance)}</b> earmarked across {funds.length} bucket{funds.length !== 1 ? 's' : ''}
            </div>
          )}
        </div>
        <button
          onClick={() => setEditing(editing === 'new' ? null : 'new')}
          aria-label="Add reserve"
          className="tap-44"
          style={{ width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-muted)', cursor: 'pointer' }}
        >
          <Plus size={16} style={{ transform: editing === 'new' ? 'rotate(45deg)' : 'none', transition: 'transform .2s ease' }} />
        </button>
      </div>

      {editing === 'new' && (
        <FundForm busy={busy} onSave={(p) => saveFund(p, true)} onCancel={() => setEditing(null)} />
      )}

      {loading ? (
        <div className="skel skel-row" />
      ) : funds.length === 0 ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>No reserves yet — tap + to add one.</div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {funds.map((f) => {
            if (editing === f.id) {
              return (
                <FundForm
                  key={f.id}
                  fund={f}
                  busy={busy}
                  onSave={(p) => saveFund({ id: f.id, ...p }, false)}
                  onDelete={() => deleteFund(f)}
                  onCancel={() => setEditing(null)}
                />
              )
            }
            const pct = f.target_amount > 0 ? Math.min(100, Math.max(0, (f.balance / f.target_amount) * 100)) : (f.balance > 0 ? 100 : 0)
            const overdrawn = f.balance < 0
            const showEntry = entryForm?.fundId === f.id
            const entries = f.entries ?? []
            const histOpen = openHistory === f.id

            return (
              <div key={f.id} className="bucket-tile">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
                  <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 'var(--fs-md)' }}>{f.name}</span>
                    <button onClick={() => setEditing(f.id)} aria-label={`Edit ${f.name}`}
                      style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)', display: 'inline-flex' }}>
                      <Pencil size={12} />
                    </button>
                  </div>
                  <div style={{ flexShrink: 0, textAlign: 'right' }}>
                    <span style={{ fontWeight: 800, fontSize: 'var(--fs-lg)', color: overdrawn ? 'var(--expense)' : 'var(--text-primary)' }}>{money(f.balance)}</span>
                    {f.target_amount > 0 && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-xs)' }}> / {money(f.target_amount)}</span>}
                  </div>
                </div>

                <div style={{ height: 7, borderRadius: 'var(--radius-pill)', background: 'var(--seg-track)', overflow: 'hidden', marginTop: 8 }}>
                  <div style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 'var(--radius-pill)',
                    background: overdrawn ? 'var(--expense)' : 'linear-gradient(90deg, var(--accent), var(--income))',
                    transition: 'width .45s ease',
                  }} />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="chip"
                      style={{ padding: '5px 11px', fontSize: 'var(--fs-2xs)', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit', color: 'var(--income-ink)' }}
                      onClick={() => { setEntryForm({ fundId: f.id, kind: 'add' }); setEntryAmt(''); setEntryNote(''); setEntryDate(today()) }}
                    >
                      <Plus size={12} /> Add
                    </button>
                    <button
                      className="chip"
                      style={{ padding: '5px 11px', fontSize: 'var(--fs-2xs)', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit', color: 'var(--expense-ink)' }}
                      onClick={() => { setEntryForm({ fundId: f.id, kind: 'spend' }); setEntryAmt(''); setEntryNote(''); setEntryDate(today()) }}
                    >
                      <Minus size={12} /> Use
                    </button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                    <span>+{money(f.saved)} · −{money(f.spent)}</span>
                    {entries.length > 0 && (
                      <button
                        onClick={() => setOpenHistory(histOpen ? null : f.id)}
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--accent)', fontSize: 'var(--fs-2xs)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 2 }}
                      >
                        Activity <ChevronDown size={12} style={{ transform: histOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
                      </button>
                    )}
                  </div>
                </div>

                {showEntry && entryForm && (
                  <div className="liquid-well" style={{ marginTop: 10, display: 'grid', gap: 8 }}>
                    <div className="stat-label">{entryForm.kind === 'add' ? 'Add funds to reserve' : 'Record spend / draw from reserve'}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
                      <input style={inp} type="number" step="0.01" placeholder="Amount ($)" value={entryAmt} onChange={(e) => setEntryAmt(e.target.value)} autoFocus />
                      <input style={inp} type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
                    </div>
                    <input style={inp} placeholder="Note (e.g. Plumber repair, Birthday gift)" value={entryNote} onChange={(e) => setEntryNote(e.target.value)} />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className={`liquid-cta ${entryForm.kind === 'add' ? 'emerald' : ''}`} disabled={busy} onClick={submitEntry} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>
                        {entryForm.kind === 'add' ? 'Save Deposit' : 'Save Draw'}
                      </button>
                      <button className="chip" disabled={busy} onClick={() => setEntryForm(null)} style={{ fontFamily: 'inherit' }}>Cancel</button>
                    </div>
                  </div>
                )}

                {histOpen && entries.length > 0 && (
                  <div className="liquid-well" style={{ marginTop: 10, padding: '6px 12px', display: 'grid', gap: 0 }}>
                    {entries.map((e) => (
                      <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--fs-xs)' }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {e.note || (e.kind === 'add' ? 'Deposit' : 'Reserve draw')}
                          </div>
                          <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-2xs)' }}>
                            {e.entry_date}{e.from_payday ? ' · Payday auto' : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                          <b style={{ color: e.kind === 'add' ? 'var(--income)' : 'var(--expense)' }}>
                            {e.kind === 'add' ? '+' : '−'}{money(e.amount)}
                          </b>
                          {!e.from_payday && (
                            <button onClick={() => deleteEntry(e.id)} aria-label="Delete entry" style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)' }}>
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function FundForm({
  fund,
  busy,
  onSave,
  onDelete,
  onCancel,
}: {
  fund?: SinkingFund
  busy: boolean
  onSave: (p: Partial<SinkingFund>) => void
  onDelete?: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(fund?.name ?? '')
  const [target, setTarget] = useState(fund ? String(fund.target_amount) : '3000')
  const [start, setStart] = useState(fund ? String(fund.starting_balance) : '0')
  const [since, setSince] = useState(fund?.since_date ?? '2027-01-01')

  return (
    <div className="liquid-well" style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Reserve name</span>
          <input style={inp} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Car Maintenance" /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Target ($)</span>
          <input style={inp} type="number" step="50" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Starting bal ($)</span>
          <input style={inp} type="number" step="10" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Since date</span>
          <input style={inp} type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={() => onSave({
          name: name.trim(),
          target_amount: parseFloat(target) || 0,
          starting_balance: parseFloat(start) || 0,
          since_date: since,
        })}>{fund ? 'Save' : 'Add Reserve'}</button>
        <button className="btn btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
        {onDelete && (
          <button className="btn btn-secondary" disabled={busy} style={{ color: 'var(--expense)', borderColor: 'var(--expense)' }} onClick={onDelete}>
            <Trash2 size={14} /> Delete
          </button>
        )}
      </div>
    </div>
  )
}
