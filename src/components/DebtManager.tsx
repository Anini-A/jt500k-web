'use client'

import { useEffect, useState, useCallback } from 'react'
import { Plus, Pencil, Trash2, ChevronDown, CheckCircle2 } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { monthShortLabel } from '@/lib/allocations'
import { useConfirm, useToast } from './Feedback'
import EditTransactionModal from './EditTransactionModal'

interface Payment { id: string; date: string; amount: number; type: string; description: string | null; source?: 'transaction' | 'allocation' }
interface Debt {
  id: string
  name: string
  amount: number
  paid: number
  remaining: number
  payments: number
  lastPayment: string | null
  history: Payment[]
}

// "Aug 1, 2026" — readable date for the payment list
const fmtDate = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })

const money = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
const money2 = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })

const inp: React.CSSProperties = {
  height: 44, padding: '0 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
  background: 'var(--kpi-bg)', color: 'var(--text-primary)', fontSize: 'var(--fs-base)', width: '100%',
  fontFamily: 'inherit', boxSizing: 'border-box',
}

export default function DebtManager() {
  const cachedDebts = cachedValue<Debt[]>('/api/debts')
  const [debts, setDebts] = useState<Debt[]>(() => cachedDebts ?? [])
  const [loading, setLoading] = useState(!cachedDebts)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  const [busy, setBusy] = useState(false)
  const [collapsed, setCollapsed] = useState(false) // visible by default — collapse on request, not the other way round
  const [showPaid, setShowPaid] = useState(false) // paid-off debts stay tucked away behind "Show N paid off"
  const [expanded, setExpanded] = useState<string | null>(null) // which debt's payment history is open
  const [editTx, setEditTx] = useState<Payment | null>(null)     // a payment being edited
  const [payoffByDebt, setPayoffByDebt] = useState<Record<string, string>>({})
  const [reconciling, setReconciling] = useState<string | null>(null)
  const [reconcileVal, setReconcileVal] = useState('')

  const load = useCallback(async () => {
    const [d, a] = await Promise.all([
      getJSON('/api/debts').catch(() => []),
      getJSON('/api/allocations').catch(() => null),
    ])
    if (Array.isArray(d)) setDebts(d)
    if (a?.debtProjection?.debts) {
      const m: Record<string, string> = {}
      for (const row of a.debtProjection.debts) {
        if (row.payoff_month) m[String(row.name).trim().toLowerCase()] = row.payoff_month
      }
      setPayoffByDebt(m)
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

  const submitReconcile = async (d: Debt) => {
    const v = parseFloat(reconcileVal)
    if (isNaN(v) || v < 0) { toast('Enter the actual remaining balance (0 or more).'); return }
    const ok = await call('PATCH', { id: d.id, reconcile_remaining: v })
    if (ok) {
      setReconciling(null)
      toast(`Reconciled ${d.name} to ${money2(v)}.`)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      window.dispatchEvent(new CustomEvent('transaction-added'))
    }
  }

  const call = async (method: string, body?: any, qs = '') => {
    setBusy(true)
    try {
      const res = await fetch('/api/debts' + qs, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
      if (!res.ok) { toast((await res.json()).error || 'Could not save.'); return false }
      await load()
      return true
    } finally { setBusy(false) }
  }

  const totalDebt = debts.reduce((s, d) => s + d.amount, 0)
  const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0)
  const totalPaid = debts.reduce((s, d) => s + Math.min(d.paid, d.amount), 0)
  const overallPct = totalDebt > 0 ? (totalPaid / totalDebt) * 100 : 0

  // Snowball order — smallest balance first, so the next payoff leads the list. Sorting
  // by size put the biggest debt on top, which buried the one closest to done: HF RBC at
  // $1,353 left of $15,000 sat below three debts with no payments against them at all.
  const activeDebts = debts.filter((d) => d.remaining > 0).sort((a, b) => a.remaining - b.remaining)
  const paidDebts = debts.filter((d) => d.remaining <= 0).sort((a, b) => a.name.localeCompare(b.name))

  // one debt row — shared by the active list and the (hidden) paid-off list
  const renderDebt = (d: Debt) => {
    const pct = d.amount > 0 ? Math.min(100, (d.paid / d.amount) * 100) : 0
    const done = d.remaining <= 0
    if (editing === d.id) {
      return <EditDebtForm key={d.id} debt={d} busy={busy}
        onSave={(p) => call('PATCH', { id: d.id, ...p }).then((ok) => ok && setEditing(null))}
        onDelete={() => confirm({ title: `Delete “${d.name}”?`, message: 'Transactions are not affected.', run: () => { call('DELETE', undefined, `?id=${d.id}`).then((ok) => ok && setEditing(null)) } })}
        onCancel={() => setEditing(null)} />
    }
    const open = expanded === d.id
    const hasHistory = d.history && d.history.length > 0
    return (
      <div key={d.id} style={{ padding: '14px 0', borderBottom: '1px solid var(--border)', opacity: done ? 0.72 : 1 }}>
        {/* header row — tap the name to expand payment history */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: done && !open ? 0 : 8 }}>
          <button onClick={() => hasHistory && setExpanded(open ? null : d.id)} aria-expanded={open}
            aria-label={open ? `Hide ${d.name} payments` : `Show ${d.name} payments`}
            style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1, background: 'transparent', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: hasHistory ? 'pointer' : 'default', textAlign: 'left', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {d.name} {done && <CheckCircle2 size={14} color="var(--income)" style={{ verticalAlign: -2 }} />}
            </span>
            {!done && payoffByDebt[d.name.trim().toLowerCase()] && (
              <span className="liquid-badge income" style={{ fontSize: 10 }}>
                ETA {monthShortLabel(payoffByDebt[d.name.trim().toLowerCase()])} {payoffByDebt[d.name.trim().toLowerCase()].slice(0, 4)}
              </span>
            )}
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <span style={{ fontWeight: 700, color: done ? 'var(--income)' : 'var(--expense)' }}>
              {done ? 'Paid off' : `${money2(d.remaining)} left`}
            </span>
            {!done && (
              <button
                onClick={() => { setReconciling(reconciling === d.id ? null : d.id); setReconcileVal(String(d.remaining)) }}
                title="Reconcile actual balance (e.g. accrued interest)"
                className="chip"
                style={{ padding: '3px 8px', fontSize: 10, fontFamily: 'inherit' }}
              >
                Reconcile
              </button>
            )}
            <button onClick={() => { setEditing(d.id); setAdding(false) }} aria-label="Edit debt" title="Edit debt"
              style={{ display: 'inline-flex', padding: 6, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <Pencil size={15} />
            </button>
          </div>
        </div>
        {reconciling === d.id && (
          <div className="liquid-well" style={{ marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-secondary)' }}>Actual balance on lender screen ($):</span>
            <input style={{ ...inp, width: 130, height: 34 }} type="number" step="0.01" value={reconcileVal} onChange={(e) => setReconcileVal(e.target.value)} />
            <button className="btn btn-primary" disabled={busy} onClick={() => submitReconcile(d)} style={{ padding: '6px 12px', fontSize: 'var(--fs-xs)' }}>Save</button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => setReconciling(null)} style={{ padding: '6px 12px', fontSize: 'var(--fs-xs)' }}>Cancel</button>
          </div>
        )}
        {!done && (
          <div style={{ height: 10, borderRadius: 'var(--radius-pill)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', overflow: 'hidden', marginBottom: 6 }}>
            <div style={{ width: `${pct}%`, height: '100%', borderRadius: 'var(--radius-pill)', transition: 'width .6s ease', background: 'linear-gradient(90deg, var(--savings), var(--income))' }} />
          </div>
        )}
        <div className="stat-label" style={{ textTransform: 'none', letterSpacing: 0 }}>
          {done
            ? `${money2(Math.min(d.paid, d.amount))} paid off`
            : `${pct.toFixed(0)}% · paid ${money2(Math.min(d.paid, d.amount))} of ${money2(d.amount)}`}
          {d.payments > 0 ? ` · ${d.payments} payment${d.payments > 1 ? 's' : ''}` : ''}
        </div>

        {/* expandable payment history */}
        {open && hasHistory && (
          <div style={{ marginTop: 10, background: 'var(--kpi-bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '4px 12px' }}>
            {d.history.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
                <span style={{ fontSize: 'var(--fs-base)', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                  {fmtDate(p.date)}{p.source === 'allocation' ? ' · Payday' : ''}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span style={{ fontSize: 'var(--fs-base)', fontWeight: 600, color: 'var(--income)', fontVariantNumeric: 'tabular-nums' }}>{money2(p.amount)}</span>
                  {p.source !== 'allocation' && (<>
                    <button onClick={() => setEditTx(p)} aria-label="Edit payment" title="Edit payment"
                      style={{ display: 'inline-flex', padding: 5, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}><Pencil size={13} /></button>
                    <button onClick={() => confirm({ title: 'Delete this payment?', message: 'Removes the transaction; the debt total updates.', run: async () => { const res = await fetch(`/api/transactions?id=${p.id}`, { method: 'DELETE' }); if (res.ok) { window.dispatchEvent(new CustomEvent('transaction-added')); load() } else toast('Could not delete.') } })}
                      aria-label="Delete payment" title="Delete payment"
                      style={{ display: 'inline-flex', padding: 5, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}><Trash2 size={13} /></button>
                  </>)}
                </div>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0 5px', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              <span>{d.payments} payment{d.payments !== 1 ? 's' : ''}</span>
              <span><b style={{ color: 'var(--text-secondary)', fontWeight: 700 }}>{money2(d.paid)}</b> paid toward this debt</span>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="card">
      {confirmNode}{toastNode}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 8 }}>
        <span className="hdr-label">Debt Management</span>
      </div>

      {/* Summary — the two figures that change. The original amount is a fixed
          reference, not a running total, so it sits with the progress line below
          rather than competing here; three long figures never fitted one row.
          minmax(0, …), not a bare 1fr: a 1fr track will not shrink below its
          content, so anything too wide grows past the card instead of giving. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, marginBottom: 14 }}>
        <div style={{ textAlign: 'left', containerType: 'inline-size' }}>
          <div className="stat-label">Remaining</div>
          <div className="hero-fig" style={{ color: totalRemaining > 0 ? 'var(--expense)' : 'var(--income)' }}>{money(totalRemaining)}</div>
        </div>
        <div style={{ textAlign: 'right', containerType: 'inline-size' }}>
          <div className="stat-label">Paid Off</div>
          <div className="hero-fig" style={{ color: 'var(--income)' }}>{money(totalPaid)}</div>
        </div>
      </div>

      {/* Overall progress */}
      {debts.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ height: 12, borderRadius: 'var(--radius-pill)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', overflow: 'hidden' }}>
            <div style={{ width: `${overallPct}%`, height: '100%', borderRadius: 'var(--radius-pill)', background: 'linear-gradient(90deg, var(--expense), var(--income))', transition: 'width .6s ease' }} />
          </div>
          {/* what the bar has covered, against the total it is measured out of */}
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginTop: 6 }}>
            <span className="stat-label" style={{ textTransform: 'none', letterSpacing: 0 }}>
              {overallPct.toFixed(1)}% repaid
            </span>
            {/* unlabelled: sitting opposite the percentage, under the bar it is the
                denominator of, it reads as the whole without needing to say so.
                The label stays for anyone who cannot see that arrangement. */}
            <span className="stat-label" aria-label={`${money(totalDebt)} original total`}
              style={{ textTransform: 'none', letterSpacing: 0, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
              {money(totalDebt)}
            </span>
          </div>
        </div>
      )}

      {/* bottom-right collapse toggle — same design as the money-flow card */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 4 }}>
        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {debts.length > 0 ? `${debts.length} ${debts.length === 1 ? 'debt' : 'debts'}${paidDebts.length ? ` · ${paidDebts.length} paid` : ''}` : ''}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button onClick={() => { setAdding((v) => !v); setEditing(null) }} aria-label={adding ? 'Cancel add debt' : 'Add debt'} title={adding ? 'Cancel' : 'Add debt'}
            className="tap-44" style={{ width: 30, height: 30, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-muted)', cursor: 'pointer' }}>
            <Plus size={16} style={{ transform: adding ? 'rotate(45deg)' : 'none', transition: 'transform .2s ease' }} />
          </button>
          <button onClick={() => setCollapsed((v) => !v)} aria-expanded={!collapsed} aria-label={collapsed ? 'Show debts' : 'Hide debts'} title={collapsed ? 'Show debts' : 'Hide debts'}
            className="tap-44" style={{ width: 30, height: 30, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-muted)', cursor: 'pointer' }}>
            <ChevronDown size={16} style={{ transform: collapsed ? 'none' : 'rotate(180deg)', transition: 'transform .2s ease' }} />
          </button>
        </div>
      </div>

      {/* Add debt — expands inline (independent of the list) */}
      {adding && (
        <div style={{ marginTop: 14, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <AddDebtForm busy={busy} onDone={async (p) => { if (await call('POST', p)) setAdding(false) }} />
        </div>
      )}

      {!collapsed && (<>
      <div style={{ marginTop: 16 }} />
      {/* Debt rows — active first; paid-off hidden behind a toggle */}
      {loading ? (
        <div style={{ padding: '6px 0' }}>{[0, 1, 2, 3].map((i) => <div key={i} className="skel skel-row" />)}</div>
      ) : debts.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
          No debts tracked yet — add your first one above.
        </div>
      ) : (
        <>
          {activeDebts.length > 0
            ? <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}>{activeDebts.map(renderDebt)}</div>
            : <div style={{ padding: '18px 0 6px', textAlign: 'center', color: 'var(--income)', fontWeight: 700 }}>🎉 Every debt paid off</div>}

          {paidDebts.length > 0 && (
            <>
              <button onClick={() => setShowPaid((v) => !v)} aria-expanded={showPaid}
                style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', justifyContent: 'center', marginTop: 4, padding: '10px 0', background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
                <CheckCircle2 size={14} color="var(--income)" />
                {showPaid ? 'Hide paid off' : `Show ${paidDebts.length} paid off`}
                <ChevronDown size={14} style={{ transform: showPaid ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
              </button>
              {showPaid && <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}>{paidDebts.map(renderDebt)}</div>}
            </>
          )}
        </>
      )}

      <p className="stat-label" style={{ textTransform: 'none', letterSpacing: 0, marginTop: 16, marginBottom: 0 }}>
        A payment counts toward a debt when its category is <strong>Debt Repayment</strong> and its description
        matches the debt name — the Add Transaction form fills this in for you when you pick a debt.
      </p>
      </>)}

      {/* edit a single payment (reuses the transactions edit modal) */}
      {editTx && (
        <EditTransactionModal
          tx={{ id: editTx.id, date: editTx.date, type: editTx.type, category: 'Debt Repayment', description: editTx.description, amount: editTx.amount }}
          onClose={() => setEditTx(null)}
          onSaved={() => { setEditTx(null); window.dispatchEvent(new CustomEvent('transaction-added')); load() }} />
      )}
    </div>
  )
}

function AddDebtForm({ busy, onDone }: { busy: boolean; onDone: (p: { name: string; amount: number }) => void }) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
        <label style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}><span className="stat-label">Debt name</span>
          <input style={inp} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. JH Margin - Water heater" /></label>
        <label style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}><span className="stat-label">Balance ($)</span>
          <input style={inp} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></label>
      </div>
      <button className="btn btn-primary" disabled={busy || !name.trim() || !parseFloat(amount)}
        onClick={() => onDone({ name: name.trim(), amount: parseFloat(amount) })}>Add debt</button>
    </div>
  )
}

function EditDebtForm({ debt, busy, onSave, onDelete, onCancel }: {
  debt: Debt; busy: boolean
  onSave: (p: { name: string; amount: number }) => void
  onDelete: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(debt.name)
  const [amount, setAmount] = useState(String(debt.amount))
  return (
    <div className="card" style={{ background: 'var(--kpi-bg)', border: '1px solid var(--border)', display: 'grid', gap: 10, margin: '8px 0' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
        <label style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}><span className="stat-label">Debt name</span>
          <input style={inp} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}><span className="stat-label">Balance ($)</span>
          <input style={inp} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" disabled={busy} onClick={() => onSave({ name: name.trim(), amount: parseFloat(amount) })}>Save</button>
        <button className="btn btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
        <button className="btn btn-secondary" disabled={busy} style={{ color: 'var(--expense)', borderColor: 'var(--expense)' }} onClick={onDelete}>
          <Trash2 size={14} /> Delete
        </button>
      </div>
      <p className="stat-label" style={{ textTransform: 'none', letterSpacing: 0, margin: 0 }}>
        Renaming changes which payments match — existing payment descriptions stay as they are.
      </p>
    </div>
  )
}
