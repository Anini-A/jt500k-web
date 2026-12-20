'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Plus, Repeat, Trash2 } from 'lucide-react'
import CategorySelect from '../CategorySelect'
import { getJSON } from '@/lib/fresh'
import { useCssSupports } from '@/lib/useCssSupports'
import { LANES, laneOf, tint } from '@/lib/lanes'
import { projectCycle } from '@/lib/billRunway'
import { today, ymd } from '@/lib/date'
import {
  dueDateOf, inp, isDate, money, recInline,
  type Category, type ConfirmDeleteTarget, type DebtOption,
} from './types'

export function RecurringTab({
  cats,
  debts,
  openDebts,
  debtPaidOff,
  saving,
  setSaving,
  onClose,
  onRequestDelete,
  resetSeq,
}: {
  cats: Category[]
  debts: DebtOption[]
  openDebts: (keep?: string) => DebtOption[]
  debtPaidOff: (name?: string | null) => boolean
  saving: boolean
  setSaving: (b: boolean) => void
  onClose: () => void
  onRequestDelete: (t: ConfirmDeleteTarget) => void
  resetSeq: number
}) {
  const [recs, setRecs] = useState<any[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [recOver, setRecOver] = useState<Record<string, { amount?: string; description?: string }>>({})
  const [recDate, setRecDate] = useState(today())
  const [confirmLog, setConfirmLog] = useState(false)
  const [recEdit, setRecEdit] = useState<null | 'new' | string>(null)
  const [recErr, setRecErr] = useState('')
  const [recFold, setRecFold] = useState<Set<string>>(() => new Set(['bills', ...LANES.map((l) => l.key)]))
  const [recForm, setRecForm] = useState({ name: '', type: 'expense', category: '', amount: '', description: '', debt_name: '' })

  const autoSize = useCssSupports('field-sizing', 'content')
  const amountWidth = (v: string | number): React.CSSProperties =>
    autoSize ? {} : { width: `calc(${Math.max(4, String(v).length)}ch + 22px)` }

  const loadRecs = useCallback(async () => {
    const [billsRes, budgetRes] = await Promise.all([
      getJSON('/api/bills').catch(() => null),
      getJSON('/api/budgets').catch(() => null),
    ])
    const bills = Array.isArray(billsRes?.bills) ? billsRes.bills : []
    const covered = new Map<string, boolean>()
    for (const a of (billsRes?.accounts ?? [])) {
      const mine = bills.filter((b: any) => b.account_id === a.id)
      if (!mine.length || !(Number(a.current_balance) > 0 || a.balance_as_of)) continue
      const cyc = projectCycle(mine, { current_balance: a.current_balance, balance_as_of: a.balance_as_of, buffer: a.buffer })
      for (const e of cyc.timeline) covered.set((e.bill as any).id, e.covered)
    }
    const merged = bills.map((b: any) => ({ ...b, src: 'bill' as const, covered: covered.get(b.id) }))
    const seen = new Set(merged.map((r: any) => String(r.name).trim().toLowerCase()))
    for (const env of (budgetRes?.envelopes ?? [])) {
      for (const it of (env.items ?? [])) {
        const key = String(it.name).trim().toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        merged.push({ id: it.id, name: it.name, amount: it.amount, category: env.category, type: env.type, debt_name: it.debt_name ?? null, src: 'budget' as const })
      }
    }
    setRecs(merged)
  }, [])

  useEffect(() => {
    loadRecs().then(() => setPicked(new Set()))
  }, [loadRecs])

  useEffect(() => {
    if (resetSeq === 0) return
    setPicked(new Set())
    setRecEdit(null)
    setRecErr('')
    setRecDate(today())
    setConfirmLog(false)
    setRecForm({ name: '', type: 'expense', category: '', amount: '', description: '', debt_name: '' })
  }, [resetSeq])

  const setOver = (id: string, patch: { amount?: string; description?: string }) =>
    setRecOver((p) => ({ ...p, [id]: { ...p[id], ...patch } }))
  const recAmount = (r: any) => {
    const o = recOver[r.id]?.amount
    const v = o === undefined ? Number(r.amount) : parseFloat(o)
    return isNaN(v) ? 0 : v
  }
  const recDesc = (r: any) => recOver[r.id]?.description || r.debt_name || r.description || r.name
  const srcOf = (id: string | null) => recs.find((r) => r.id === id)?.src ?? 'bill'
  const toggleFold = (k: string) => setRecFold((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n })

  const visibleRecs = recs.filter((r) => !debtPaidOff(r.debt_name))
  const retiredCount = recs.length - visibleRecs.length

  const grouped = {
    income: cats.filter((c) => c.type === 'income'),
    expense: cats.filter((c) => c.type === 'expense'),
    savings: cats.filter((c) => c.type === 'savings'),
  }

  const recType = (r: any) => r.type ?? cats.find((c) => c.name === r.category)?.type ?? 'expense'
  const recGroup = (r: any) => laneOf(recType(r), r.category)
  const isBillRow = (r: any) => r.src === 'bill'

  const debtRows = (() => {
    const plannedFor = (name: string) => visibleRecs
      .filter((r) => recGroup(r) === 'debt' && r.debt_name === name)
      .reduce((n, r) => n + Number(r.amount), 0)
    const rows = openDebts().map((d) => {
      const planned = plannedFor(d.name)
      const last = d.history?.[0]?.amount ?? 0
      return {
        id: `debt:${d.name}`,
        name: d.name,
        debt_name: d.name,
        amount: planned || last || 0,
        planned,
        remaining: d.remaining ?? 0,
        category: 'Debt Repayment',
        type: 'expense' as const,
      }
    })
    const unlinked = visibleRecs.filter((r) => recGroup(r) === 'debt' && !r.debt_name && !isBillRow(r))
    const billed = new Set(visibleRecs.filter((r) => isBillRow(r) && r.debt_name).map((r: any) => r.debt_name))
    return [...rows.filter((r) => !billed.has(r.debt_name)).sort((a, b) => b.amount - a.amount || b.remaining - a.remaining), ...unlinked]
  })()

  const billRows = visibleRecs.filter(isBillRow).sort((a: any, b: any) => (a.day ?? 99) - (b.day ?? 99))

  const isPaid = (r: any) => {
    if (r.src !== 'bill') return false
    if (r.covered !== undefined) return r.covered
    const now = new Date()
    const d = dueDateOf(r, now)
    return d ? d <= now : false
  }

  const dueBadge = (r: any) => {
    const d = dueDateOf(r, new Date())
    if (!d) return null
    return (
      <span style={{ flexShrink: 0, width: 46, fontSize: 'var(--fs-2xs)', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: isPaid(r) ? 'var(--income)' : 'var(--expense)' }}>
        {d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}
      </span>
    )
  }

  const rowsOfGroup = (key: string) =>
    key === 'debt' ? debtRows
      : key === 'bills' ? billRows
        : visibleRecs.filter((r) => recGroup(r) === key && !isBillRow(r))

  const REC_GROUPS = [{ key: 'bills', label: 'Bills', token: 'accent', ...tint('accent') }, ...LANES]
  const recGroupsPresent = REC_GROUPS.filter((g) => rowsOfGroup(g.key).length > 0)
  const allRows = REC_GROUPS.flatMap((g) => rowsOfGroup(g.key))
  const pickedRows = allRows.filter((r) => picked.has(r.id) && recAmount(r) > 0)
  const pickedTotal = pickedRows.reduce((s, r) => s + recAmount(r), 0)

  const logRecurring = async () => {
    const chosen = allRows.filter((r) => picked.has(r.id) && recAmount(r) > 0)
    if (!chosen.length) return
    setSaving(true)
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(chosen.map((r) => {
          const d = dueDateOf(r, new Date(recDate + 'T00:00:00'))
          return { date: d ? ymd(d) : recDate, type: recType(r), category: r.category, amount: recAmount(r), description: recDesc(r) }
        })),
      })
      if (res.ok) {
        setRecOver({})
        onClose()
        window.dispatchEvent(new CustomEvent('transaction-added'))
      } else {
        setRecErr((await res.json()).error || 'Could not log.')
      }
    } finally {
      setSaving(false)
    }
  }

  const setRecLocal = (id: string, patch: Record<string, unknown>) =>
    setRecs((prev) => prev.map((r) => r.id === id ? { ...r, ...patch } : r))
  const patchRec = (id: string, patch: Record<string, unknown>) => {
    setRecLocal(id, patch)
    fetch(srcOf(id) === 'budget' ? '/api/budgets' : '/api/bills', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    }).then((res) => { if (!res.ok) loadRecs() }).catch(() => loadRecs())
  }

  const startNewRec = () => {
    setRecForm({ name: '', type: 'expense', category: '', amount: '', description: '', debt_name: '' })
    setRecEdit('new')
  }

  const saveRec = async () => {
    const amount = parseFloat(recForm.amount)
    if (!recForm.name.trim() || !recForm.category || !(amount > 0)) {
      setRecErr('Name, category and a positive amount are required.')
      return
    }
    const payload = { name: recForm.name.trim(), type: recForm.type, category: recForm.category, amount, description: recForm.description, debt_name: recForm.debt_name }
    setSaving(true)
    try {
      const res = recEdit === 'new'
        ? await fetch('/api/budgets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        : await fetch(srcOf(recEdit) === 'budget' ? '/api/budgets' : '/api/bills', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: recEdit, ...payload }) })
      if (res.ok) { setRecEdit(null); setRecErr(''); await loadRecs() }
      else setRecErr((await res.json()).error || 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  const requestDeleteRec = (id: string, name?: string) => onRequestDelete({
    name: name || 'this recurring item',
    onConfirm: async () => {
      await fetch(`${srcOf(id) === 'budget' ? '/api/budgets' : '/api/bills'}?id=${id}`, { method: 'DELETE' }).catch(() => {})
      setRecEdit(null)
      await loadRecs()
    },
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
      {recEdit === 'new' ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 'var(--fs-md)', display: 'flex', alignItems: 'center', gap: 7 }}><Repeat size={15} /> New recurring item</div>
          <div className="form-2">
            <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Name</span>
              <input style={inp} value={recForm.name} onChange={(e) => setRecForm({ ...recForm, name: e.target.value })} placeholder="e.g. Rent" /></label>
            <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Type</span>
              <select style={inp} value={recForm.type} onChange={(e) => setRecForm({ ...recForm, type: e.target.value, category: '' })}>
                <option value="income">Income</option><option value="expense">Expense</option><option value="savings">Savings</option>
              </select></label>
          </div>
          <div className="form-2">
            <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Category</span>
              <CategorySelect value={recForm.category} onChange={(v) => setRecForm({ ...recForm, category: v })} cats={cats.filter((c) => c.type === recForm.type)} /></label>
            <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Amount</span>
              <input style={inp} type="number" step="0.01" value={recForm.amount} onChange={(e) => setRecForm({ ...recForm, amount: e.target.value })} placeholder="0.00" /></label>
          </div>
          {recForm.category === 'Debt Repayment' && openDebts(recForm.debt_name).length > 0 && (
            <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Which debt?</span>
              <select style={inp} value={debts.some((d) => d.name === recForm.debt_name) ? recForm.debt_name : ''}
                onChange={(e) => setRecForm({ ...recForm, debt_name: e.target.value })}>
                <option value="">— pick a debt —</option>
                {openDebts(recForm.debt_name).map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
              </select></label>
          )}
          <label style={{ display: 'grid', gap: 4 }}><span className="stat-label">Description (optional)</span>
            <input style={inp} value={recForm.description} onChange={(e) => setRecForm({ ...recForm, description: e.target.value })} placeholder="e.g. matches a debt name" /></label>
          {recErr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--expense)', fontWeight: 600 }}>{recErr}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={saveRec}>{recEdit === 'new' ? 'Add' : 'Save'}</button>
            <button className="btn btn-secondary" onClick={() => { setRecEdit(null); setRecErr('') }}>Cancel</button>
            {recEdit !== 'new' && <button className="btn btn-secondary" style={{ flex: '0 0 auto' }} onClick={() => recEdit && requestDeleteRec(recEdit)}><Trash2 size={14} /> Delete</button>}
          </div>
        </div>
      ) : recs.length === 0 ? (
        <div style={{ display: 'grid', gap: 12, justifyItems: 'center', textAlign: 'center', padding: '8px 0' }}>
          <p className="stat-label" style={{ textTransform: 'none', letterSpacing: 0, margin: 0 }}>
            No recurring items yet. Add your regulars (rent, subs, paycheques…), then log them here in one tap.
          </p>
          <button className="btn btn-primary" onClick={startNewRec}><Plus size={15} /> Add recurring item</button>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <button type="button" className="modal-add" onClick={startNewRec} title="New recurring item">New</button>
            <input type="date" value={recDate} onChange={(e) => setRecDate(e.target.value)} aria-label="Log for date"
              style={{ flexShrink: 0, height: 34, padding: '0 14px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--surface-1)', color: 'var(--text-primary)', fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit', WebkitAppearance: 'none', appearance: 'none', outline: 'none' }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: '1 1 auto', minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
            {recGroupsPresent.map((g) => {
              const groupRows = rowsOfGroup(g.key)
              const folded = recFold.has(g.key)
              const pickedHere = groupRows.filter((r) => picked.has(r.id)).length
              return (
                <div key={g.key}>
                  <button type="button" onClick={() => toggleFold(g.key)} aria-expanded={!folded}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: g.bg, color: g.fg, padding: '3px 9px 3px 11px', borderRadius: 'var(--radius-pill)', fontSize: 'var(--fs-xs)', fontWeight: 700, marginBottom: 6, border: 'none', fontFamily: 'inherit', cursor: 'pointer' }}>
                    {g.label}
                    <span style={{ opacity: 0.75, fontWeight: 600 }}>{pickedHere > 0 ? `${pickedHere}/${groupRows.length}` : groupRows.length}</span>
                    <ChevronDown size={13} style={{ transform: folded ? 'rotate(-90deg)' : 'none', transition: 'transform .18s ease' }} />
                  </button>
                  <div style={{ display: folded ? 'none' : 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}>
                    {groupRows.map((r) => {
                      const on = picked.has(r.id)
                      const toggle = () => setPicked((p) => { const n = new Set(p); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n })
                      const rolled = String(r.id).startsWith('debt:')
                      if (rolled) return (
                        <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 'var(--radius-md)', background: on ? 'var(--accent-soft)' : 'transparent', transition: 'background .16s ease' }}>
                          <input type="checkbox" checked={on} onChange={toggle} aria-label={`Select ${r.name}`} style={{ flexShrink: 0 }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 'var(--fs-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                              {money(r.remaining)} left{r.planned > 0 ? ` · ${money(r.planned)}/mo planned` : ''}
                            </div>
                          </div>
                          <div style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 1, width: 104 }}>
                            <span style={{ fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text-muted)', flexShrink: 0 }}>$</span>
                            <input inputMode="decimal" value={recOver[r.id]?.amount ?? String(r.amount)} aria-label="Amount" className="rec-inline field-sized"
                              onChange={(e) => setOver(r.id, { amount: e.target.value.replace(/[^0-9.]/g, '') })}
                              onBlur={(e) => { if (!(parseFloat(e.target.value) > 0)) setRecOver((p) => { const n = { ...p }; delete n[r.id]?.amount; if (n[r.id] && !n[r.id].amount && !n[r.id].description) delete n[r.id]; return { ...n } }) }}
                              style={{ ...recInline, ...amountWidth(recOver[r.id]?.amount ?? r.amount), minWidth: 0, maxWidth: 96, textAlign: 'right', fontWeight: 700, fontSize: 'var(--fs-md)', fontVariantNumeric: 'tabular-nums' }} />
                          </div>
                          <span style={{ width: 25, flexShrink: 0 }} />
                        </div>
                      )
                      return (
                        <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 'var(--radius-md)', background: on ? 'var(--accent-soft)' : 'transparent', transition: 'background .16s ease' }}>
                          <input type="checkbox" checked={on} onChange={toggle} aria-label={`Select ${r.name}`} style={{ flexShrink: 0 }} />
                          {dueBadge(r)}
                          <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 1 }}>
                            <input value={r.name} aria-label="Name" className="rec-inline"
                              onChange={(e) => setRecLocal(r.id, { name: e.target.value })}
                              onBlur={(e) => e.target.value.trim() ? patchRec(r.id, { name: e.target.value.trim() }) : loadRecs()}
                              style={{ ...recInline, fontWeight: 600, fontSize: 'var(--fs-md)' }} />
                            <select value={r.category} aria-label="Category" className="rec-inline"
                              onChange={(e) => { const c = cats.find((x) => x.name === e.target.value); patchRec(r.id, { category: e.target.value, type: c?.type ?? r.type }) }}
                              style={{ ...recInline, fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', width: 'auto', maxWidth: '100%' }}>
                              <optgroup label="Income">{grouped.income.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</optgroup>
                              <optgroup label="Expense">{grouped.expense.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</optgroup>
                              <optgroup label="Savings">{grouped.savings.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</optgroup>
                            </select>
                            {r.category === 'Debt Repayment' && openDebts(r.debt_name).length > 0 && (
                              <select value={debts.some((d) => d.name === r.debt_name) ? r.debt_name : ''} aria-label="Which debt"
                                onChange={(e) => patchRec(r.id, { debt_name: e.target.value })} className="rec-inline"
                                style={{ ...recInline, fontSize: 'var(--fs-xs)', color: debts.some((d) => d.name === r.debt_name) ? 'var(--text-secondary)' : 'var(--expense)', width: 'auto', maxWidth: '100%' }}>
                                <option value="">— which debt? —</option>
                                {openDebts(r.debt_name).map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
                              </select>
                            )}
                          </div>
                          <div style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 1, width: 104 }}>
                            <span style={{ fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text-muted)', flexShrink: 0 }}>$</span>
                            <input inputMode="decimal" value={recOver[r.id]?.amount ?? String(r.amount)} aria-label="Amount" className="rec-inline field-sized"
                              size={1}
                              onChange={(e) => setOver(r.id, { amount: e.target.value.replace(/[^0-9.]/g, '') })}
                              onBlur={(e) => { if (!(parseFloat(e.target.value) > 0)) setRecOver((p) => { const n = { ...p }; delete n[r.id]?.amount; if (n[r.id] && !n[r.id].amount && !n[r.id].description) delete n[r.id]; return { ...n } }) }}
                              style={{ ...recInline, ...amountWidth(recOver[r.id]?.amount ?? r.amount), minWidth: 0, maxWidth: 96, textAlign: 'right', fontWeight: 700, fontSize: 'var(--fs-md)', fontVariantNumeric: 'tabular-nums' }} />
                          </div>
                          <button type="button" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => requestDeleteRec(r.id, r.name)}
                            style={{ flexShrink: 0, display: 'inline-flex', padding: 5, borderRadius: 'var(--radius-xs)', border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}><Trash2 size={15} /></button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
          {retiredCount > 0 && (
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              {retiredCount} paid-off item{retiredCount !== 1 ? 's' : ''} hidden.
            </div>
          )}
          {recErr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--expense)', fontWeight: 600 }}>{recErr}</div>}
          <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', height: 46 }} disabled={saving || pickedRows.length === 0} onClick={() => setConfirmLog(true)}>
            {saving ? 'Logging…'
              : picked.size === 0 ? 'Select items to log'
              : pickedRows.length === 0 ? 'Enter an amount'
              : `Log ${pickedRows.length} item${pickedRows.length !== 1 ? 's' : ''} · ${money(pickedTotal)}`}
          </button>
        </>
      )}

      {confirmLog && (
        <div onClick={() => setConfirmLog(false)} style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)', borderRadius: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, zIndex: 10 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--surface-1)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: 18, width: '100%', maxWidth: 380, maxHeight: '100%', display: 'flex', flexDirection: 'column', gap: 12, boxShadow: '0 12px 34px rgba(0,0,0,0.35)' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 'var(--fs-lg)' }}>Log {pickedRows.length} item{pickedRows.length !== 1 ? 's' : ''}?</div>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginTop: 2 }}>
                Dated {isDate(recDate) ? new Date(recDate + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : recDate}
              </div>
            </div>
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'grid', gap: 6 }}>
              {pickedRows.map((r) => (
                <div key={r.id} style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '9px 11px', borderRadius: 'var(--radius-md)', background: 'var(--kpi-bg)' }}>
                  <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--fs-base)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.name}
                    <span style={{ display: 'block', fontSize: 'var(--fs-xs)', fontWeight: 400, color: 'var(--text-muted)' }}>{r.category}</span>
                  </span>
                  <span style={{ flexShrink: 0, fontWeight: 700, fontSize: 'var(--fs-base)', fontVariantNumeric: 'tabular-nums' }}>{money(recAmount(r))}</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', paddingTop: 2 }}>
              <span className="stat-label">Total</span>
              <span style={{ fontWeight: 800, fontSize: 'var(--fs-lg)', fontVariantNumeric: 'tabular-nums' }}>{money(pickedTotal)}</span>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-secondary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={() => setConfirmLog(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={() => { setConfirmLog(false); logRecurring() }}>
                {saving ? 'Logging…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
