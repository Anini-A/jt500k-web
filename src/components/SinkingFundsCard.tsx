'use client'

import { useCallback, useEffect, useState } from 'react'
import { Pencil, PiggyBank, Plus, Trash2 } from 'lucide-react'
import { getJSON } from '@/lib/fresh'
import { useConfirm, useToast } from './Feedback'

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
}

interface Cat { name: string; type: string }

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

const STARTERS = [
  { name: 'Vacation & Travel', target_amount: 3000, starting_balance: 0, save_category: 'Vacation Saving', spend_category: 'Travel', since_date: '2026-01-01' },
  { name: 'Emergency & Home Repair', target_amount: 8000, starting_balance: 0, save_category: 'Emergency fund', spend_category: 'Misc', since_date: '2026-01-01' },
  { name: 'Gifts & Holidays', target_amount: 2400, starting_balance: 0, save_category: null, spend_category: 'Gifts', since_date: '2026-01-01' },
]

export default function SinkingFundsCard() {
  const [funds, setFunds] = useState<SinkingFund[]>([])
  const [totalBalance, setTotalBalance] = useState(0)
  const [cats, setCats] = useState<Cat[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<'new' | string | null>(null)
  const [busy, setBusy] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()

  const load = useCallback(async () => {
    const [d, c] = await Promise.all([
      getJSON('/api/sinking-funds').catch(() => null),
      getJSON('/api/categories').catch(() => []),
    ])
    if (d && !d.error) {
      setFunds(d.funds || [])
      setTotalBalance(Number(d.totalBalance) || 0)
    }
    if (Array.isArray(c)) setCats(c)
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('transaction-added', load)
    return () => window.removeEventListener('transaction-added', load)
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
        toast((await res.json().catch(() => ({}))).error || 'Could not save fund.')
        return false
      }
      setEditing(null)
      await load()
      window.dispatchEvent(new CustomEvent('transaction-added'))
      return true
    } finally {
      setBusy(false)
    }
  }

  const addStarter = async (starter: typeof STARTERS[number]) => {
    const saveExists = starter.save_category && cats.some((c) => c.name === starter.save_category)
    const spendExists = starter.spend_category && cats.some((c) => c.name === starter.spend_category)
    await saveFund({
      ...starter,
      save_category: saveExists ? starter.save_category : null,
      spend_category: spendExists ? starter.spend_category : null,
    }, true)
  }

  const deleteFund = (f: SinkingFund) => {
    confirm({
      title: `Delete “${f.name}”?`,
      message: 'Your transactions are kept — only the bucket definition is removed.',
      run: async () => {
        const res = await fetch(`/api/sinking-funds?id=${f.id}`, { method: 'DELETE' })
        if (!res.ok) { toast('Could not delete.'); return }
        setEditing(null)
        await load()
        window.dispatchEvent(new CustomEvent('transaction-added'))
      },
    })
  }

  const saveCats = cats.filter((c) => c.type === 'savings')
  const spendCats = cats.filter((c) => c.type === 'expense')

  return (
    <div className="card" style={{ marginTop: 16 }}>
      {confirmNode}{toastNode}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <div>
          <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <PiggyBank size={14} /> Sinking Funds
          </span>
          {funds.length > 0 && (
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 3 }}>
              <b style={{ color: totalBalance < 0 ? 'var(--expense)' : 'var(--income)', fontVariantNumeric: 'tabular-nums' }}>{money(totalBalance)}</b> available across {funds.length} bucket{funds.length !== 1 ? 's' : ''}
            </div>
          )}
        </div>
        <button
          onClick={() => setEditing(editing === 'new' ? null : 'new')}
          aria-label={editing === 'new' ? 'Cancel add fund' : 'Add sinking fund'}
          className="tap-44"
          style={{ width: 30, height: 30, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-muted)', cursor: 'pointer' }}
        >
          <Plus size={16} style={{ transform: editing === 'new' ? 'rotate(45deg)' : 'none', transition: 'transform .2s ease' }} />
        </button>
      </div>

      {editing === 'new' && (
        <FundForm
          saveCats={saveCats}
          spendCats={spendCats}
          busy={busy}
          onSave={(p) => saveFund(p, true)}
          onCancel={() => setEditing(null)}
        />
      )}

      {loading ? (
        <div className="skel skel-row" />
      ) : funds.length === 0 ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', lineHeight: 1.45 }}>
            Save-to-spend buckets keep lumpy expenses (travel, home repairs, gifts) from distorting your monthly budget. Start with one:
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {STARTERS.map((s) => (
              <button key={s.name} className="btn btn-secondary" disabled={busy} onClick={() => addStarter(s)}
                style={{ fontSize: 'var(--fs-xs)', padding: '7px 12px' }}>
                <Plus size={13} /> {s.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {funds.map((f) => {
            if (editing === f.id) {
              return (
                <FundForm
                  key={f.id}
                  fund={f}
                  saveCats={saveCats}
                  spendCats={spendCats}
                  busy={busy}
                  onSave={(p) => saveFund({ id: f.id, ...p }, false)}
                  onDelete={() => deleteFund(f)}
                  onCancel={() => setEditing(null)}
                />
              )
            }
            const pct = f.target_amount > 0 ? Math.min(100, Math.max(0, (f.balance / f.target_amount) * 100)) : (f.balance > 0 ? 100 : 0)
            const overdrawn = f.balance < 0
            return (
              <div key={f.id} style={{ padding: '10px 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 6 }}>
                  <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 600, fontSize: 'var(--fs-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                    <button onClick={() => setEditing(f.id)} aria-label={`Edit ${f.name}`} title="Edit fund"
                      style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)', display: 'inline-flex', opacity: 0.7 }}>
                      <Pencil size={12} />
                    </button>
                  </div>
                  <div style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                    <span style={{ fontWeight: 700, fontSize: 'var(--fs-lg)', color: overdrawn ? 'var(--expense)' : 'var(--text-primary)' }}>{money(f.balance)}</span>
                    {f.target_amount > 0 && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}> / {money(f.target_amount)}</span>}
                  </div>
                </div>
                <div style={{ height: 6, borderRadius: 'var(--radius-pill)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', overflow: 'hidden' }}>
                  <div style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 'var(--radius-pill)',
                    background: overdrawn ? 'var(--expense)' : 'linear-gradient(90deg, var(--savings), var(--income))',
                    transition: 'width .5s ease',
                  }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginTop: 6, fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                  <span>
                    +{money(f.saved)} saved{f.save_category ? ` (${f.save_category})` : ''}
                    {' · '}−{money(f.spent)} spent{f.spend_category ? ` (${f.spend_category})` : ''}
                  </span>
                  <span>since {f.since_date}</span>
                </div>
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
  saveCats,
  spendCats,
  busy,
  onSave,
  onDelete,
  onCancel,
}: {
  fund?: SinkingFund
  saveCats: Cat[]
  spendCats: Cat[]
  busy: boolean
  onSave: (p: Partial<SinkingFund>) => void
  onDelete?: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(fund?.name ?? '')
  const [target, setTarget] = useState(fund ? String(fund.target_amount) : '3000')
  const [start, setStart] = useState(fund ? String(fund.starting_balance) : '0')
  const [saveCat, setSaveCat] = useState(fund?.save_category ?? '')
  const [spendCat, setSpendCat] = useState(fund?.spend_category ?? '')
  const [since, setSince] = useState(fund?.since_date ?? '2026-01-01')

  return (
    <div style={{ background: 'var(--kpi-bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: 12, display: 'grid', gap: 10, marginBottom: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Fund name</span>
          <input style={inp} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Home Repairs" /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Target ($)</span>
          <input style={inp} type="number" step="50" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Starting bal ($)</span>
          <input style={inp} type="number" step="10" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Since date</span>
          <input style={inp} type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Saved via</span>
          <select style={inp} value={saveCat} onChange={(e) => setSaveCat(e.target.value)}>
            <option value="">— none —</option>
            {saveCats.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Spent via</span>
          <select style={inp} value={spendCat} onChange={(e) => setSpendCat(e.target.value)}>
            <option value="">— none —</option>
            {spendCats.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select></label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={() => onSave({
          name: name.trim(),
          target_amount: parseFloat(target) || 0,
          starting_balance: parseFloat(start) || 0,
          save_category: saveCat || null,
          spend_category: spendCat || null,
          since_date: since,
        })}>{fund ? 'Save' : 'Add fund'}</button>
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
