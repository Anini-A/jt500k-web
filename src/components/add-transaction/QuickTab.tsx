'use client'

import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { hapticSuccess } from '@/lib/haptics'
import { today } from '@/lib/date'
import { inp, money, type Category, type DebtOption } from './types'

const TYPES = [
  { k: 'expense', label: 'Expense' },
  { k: 'income', label: 'Income' },
  { k: 'savings', label: 'Savings' },
] as const

export function QuickTab({
  cats,
  debts,
  openDebts,
  saving,
  setSaving,
  onClose,
  resetSeq,
}: {
  cats: Category[]
  debts: DebtOption[]
  openDebts: (keep?: string) => DebtOption[]
  saving: boolean
  setSaving: (b: boolean) => void
  onClose: () => void
  resetSeq: number
}) {
  const [form, setForm] = useState({
    date: today(),
    type: 'expense',
    category: '',
    amount: '',
    description: '',
  })
  const [singleErr, setSingleErr] = useState('')
  const [savedFlash, setSavedFlash] = useState(false)
  const [saved, setSaved] = useState<null | { amount: number; category: string; type: string }>(null)
  const [dateOpen, setDateOpen] = useState(false)

  useEffect(() => {
    if (resetSeq === 0) return
    setForm({ date: today(), type: 'expense', category: '', amount: '', description: '' })
    setSingleErr('')
    setSaved(null)
    setDateOpen(false)
    setSavedFlash(false)
  }, [resetSeq])

  const submitSingle = async () => {
    setSingleErr('')
    const amt = parseFloat(form.amount)
    if (!(amt > 0)) { setSingleErr('Enter an amount.'); return }
    if (!form.category) { setSingleErr('Pick a category.'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, amount: amt }),
      })
      if (!res.ok) { setSingleErr((await res.json()).error || 'Could not save.'); return }
      hapticSuccess()
      window.dispatchEvent(new CustomEvent('transaction-added'))
      setSaved({ amount: amt, category: form.category, type: form.type })
    } finally {
      setSaving(false)
    }
  }

  const addAnother = () => {
    setSaved(null)
    setSingleErr('')
    setForm((f) => ({ ...f, category: '', amount: '', description: '' }))
    setDateOpen(false)
  }

  const catsForType = cats.filter((c) => c.type === form.type)
  const dateLabel =
    form.date === today()
      ? 'Today'
      : new Date(form.date + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })

  if (saved) {
    const sc = saved.type === 'income' ? 'var(--income)' : saved.type === 'savings' ? 'var(--savings)' : 'var(--expense)'
    return (
      <div style={{ display: 'grid', gap: 18, justifyItems: 'center', textAlign: 'center', padding: '18px 0 6px' }}>
        <div style={{ width: 56, height: 56, borderRadius: 'var(--radius-pill)', background: 'var(--income-soft)', color: 'var(--income-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 700 }}>✓</div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 'var(--fs-md)', color: 'var(--text-secondary)' }}>Saved</div>
          <div style={{ fontWeight: 800, fontSize: 'var(--fs-hero)', letterSpacing: '-0.03em', marginTop: 4, color: sc }}>{money(saved.amount)}</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: 4 }}>{saved.category}</div>
        </div>
        <div style={{ display: 'flex', gap: 10, width: '100%' }}>
          <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} onClick={addAnother}><Plus size={15} /> Add another</button>
          <button className="btn btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>Done</button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submitSingle() }} style={{ display: 'grid', gap: 16 }}>
      {/* amount hero */}
      <div style={{ textAlign: 'center', padding: '6px 0 2px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, maxWidth: '100%' }}>
          <span style={{ fontSize: 'var(--fs-card)', fontWeight: 700, color: form.amount ? 'var(--text-primary)' : 'var(--text-muted)' }}>$</span>
          <input autoFocus inputMode="decimal" value={form.amount} placeholder="0.00"
            onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^0-9.]/g, '') })}
            style={{ fontSize: 'var(--fs-hero)', fontWeight: 800, letterSpacing: '-0.02em', border: 'none', background: 'transparent', textAlign: 'left', outline: 'none', color: 'var(--text-primary)', fontFamily: 'inherit', width: `${Math.max(6, form.amount.length + 2)}ch`, maxWidth: '100%' }} />
        </div>
      </div>

      {/* type toggle */}
      <div style={{ display: 'flex', gap: 3, background: 'var(--kpi-bg)', borderRadius: 'var(--radius-pill)', padding: 3 }}>
        {TYPES.map((t) => {
          const on = form.type === t.k
          const c = t.k === 'income' ? 'var(--income)' : t.k === 'savings' ? 'var(--savings)' : 'var(--expense)'
          return (
            <button key={t.k} type="button" onClick={() => setForm({ ...form, type: t.k, category: '' })}
              style={{ flex: 1, padding: '9px 0', borderRadius: 'var(--radius-pill)', border: 'none', cursor: 'pointer', fontSize: 'var(--fs-base)', fontWeight: 700, fontFamily: 'inherit', background: on ? 'var(--surface-1)' : 'transparent', color: on ? c : 'var(--text-muted)', boxShadow: on ? '0 1px 3px rgba(0,0,0,0.12)' : 'none' }}>{t.label}</button>
          )
        })}
      </div>

      {/* category — native select (iOS wheel picker, closes reliably) */}
      <label style={{ display: 'grid', gap: 5 }}><span className="stat-label">Category</span>
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}
          style={{ ...inp, color: form.category ? 'var(--text-primary)' : 'var(--text-muted)' }}>
          <option value="">— select —</option>
          {catsForType.map((c) => <option key={c.name} value={c.name} style={{ color: 'var(--text-primary)' }}>{c.name}</option>)}
        </select></label>

      {form.category === 'Debt Repayment' && openDebts(form.description).length > 0 && (
        <label style={{ display: 'grid', gap: 5 }}><span className="stat-label">Which debt?</span>
          <select value={debts.some((d) => d.name === form.description) ? form.description : ''}
            onChange={(e) => setForm({ ...form, description: e.target.value })} style={inp}>
            <option value="">— pick a debt (fills description) —</option>
            {openDebts(form.description).map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
          </select></label>
      )}

      {/* description */}
      <label style={{ display: 'grid', gap: 5 }}><span className="stat-label">Note <span style={{ textTransform: 'none', letterSpacing: 0, color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span></span>
        <input type="text" placeholder="e.g. Groceries at Costco" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} style={inp} /></label>

      {/* date — a chip that expands to a picker; defaults to Today */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="stat-label">Date</span>
        {dateOpen ? (
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} autoFocus
            style={{ ...inp, width: 'auto', height: 38, WebkitAppearance: 'none', appearance: 'none' }} />
        ) : (
          <button type="button" onClick={() => setDateOpen(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 14px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--surface-1)', color: 'var(--text-primary)', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit' }}>{dateLabel} ▾</button>
        )}
        {savedFlash && <span style={{ marginLeft: 'auto', color: 'var(--income)', fontWeight: 600, fontSize: 'var(--fs-sm)' }}>✓ Saved</span>}
      </div>

      {singleErr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--expense)', fontWeight: 600 }}>{singleErr}</div>}

      <button className="btn btn-primary" type="submit" disabled={saving} style={{ width: '100%', justifyContent: 'center' }}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}
