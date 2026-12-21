'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Minus, Pencil, Plus, RotateCw, Trash2, Upload } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import RegisteredRoomCard from '@/components/RegisteredRoomCard'
import BillRunway from '@/components/BillRunway'
import { useConfirm, useToast } from '@/components/Feedback'
import { getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { monthShortLabel } from '@/lib/allocations'
import { projectCycle } from '@/lib/billRunway'
import { useLockScroll } from '@/lib/lockScroll'

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })
const money0 = (n: number) =>
  Math.round(n).toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 })

interface DebtPayment { id: string; date: string; amount: number; description: string | null; source?: 'transaction' | 'allocation' }
interface Debt { id: string; name: string; amount: number; paid: number; remaining: number; payments: number; history: DebtPayment[] }
interface FundEntry { id: string; entry_date: string; kind: 'add' | 'spend'; amount: number; note: string | null; from_payday: boolean }
interface Fund { id: string; name: string; target_amount: number; balance: number; saved: number; spent: number; entries?: FundEntry[] }
interface Holding { id: string; owner: string; account_type: string; account_number: string; symbol: string; name: string | null; quantity: number; market_value_cad: number; book_value_cad: number }
interface Asset { id: string; owner: string; name: string; kind: string | null; value_cad: number }
interface BillAccount { id: string; name: string; current_balance: number; balance_as_of: string | null; buffer: number }
interface Bill { id: string; account_id: string | null; name: string; day: number; amount: number; quarterly?: boolean; next_due?: string | null; active?: boolean }

export default function BalancesPage() {
  const [debts, setDebts] = useState<Debt[]>([])
  const [payoffMap, setPayoffMap] = useState<Record<string, string>>({})
  const [debtFreeMonth, setDebtFreeMonth] = useState<string | null>(null)
  const [funds, setFunds] = useState<Fund[]>([])
  const [billAccounts, setBillAccounts] = useState<BillAccount[]>([])
  const [bills, setBills] = useState<Bill[]>([])
  const [holdings, setHoldings] = useState<Holding[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [loading, setLoading] = useState(true)

  // Local expand states (zero surprise navigation!)
  const [openDebtId, setOpenDebtId] = useState<string | null>(null)
  const [showPaidDebts, setShowPaidDebts] = useState(false)
  const [addingDebt, setAddingDebt] = useState(false)
  const [newDebtName, setNewDebtName] = useState('')
  const [newDebtAmt, setNewDebtAmt] = useState('')
  const [reconcileDraft, setReconcileDraft] = useState<Record<string, string>>({})

  const [openFundId, setOpenFundId] = useState<string | null>(null)
  const [fundAction, setFundAction] = useState<{ id: string; kind: 'add' | 'spend' } | null>(null)
  const [fundAmt, setFundAmt] = useState('')
  const [fundNote, setFundNote] = useState('')

  const [billSheetOpen, setBillSheetOpen] = useState(false)
  const [openAcctKey, setOpenAcctKey] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  useLockScroll(billSheetOpen)

  const load = useCallback(async () => {
    const [d, a, f, b, h] = await Promise.all([
      getJSON('/api/debts').catch(() => []),
      getJSON('/api/allocations').catch(() => null),
      getJSON('/api/sinking-funds').catch(() => null),
      getJSON('/api/bills').catch(() => null),
      getJSON('/api/holdings').catch(() => null),
    ])
    if (Array.isArray(d)) setDebts(d)
    if (a?.debtProjection) {
      setDebtFreeMonth(a.debtProjection.debt_free_month || null)
      const m: Record<string, string> = {}
      for (const row of a.debtProjection.debts || []) {
        if (row.payoff_month) m[String(row.name).trim().toLowerCase()] = row.payoff_month
      }
      setPayoffMap(m)
    }
    if (f && Array.isArray(f.funds)) setFunds(f.funds)
    if (b && !b.error) {
      setBillAccounts(b.accounts || [])
      setBills(b.bills || [])
    }
    if (h && !h.error) {
      setHoldings((h.rows || []).map((r: any) => ({ ...r, market_value_cad: Number(r.market_value_cad) || 0, book_value_cad: Number(r.book_value_cad) || 0 })))
      setAssets((h.assets || []).map((x: any) => ({ ...x, value_cad: Number(x.value_cad) || 0 })))
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('allocation-updated', load)
    window.addEventListener('transaction-added', load)
    return () => {
      window.removeEventListener('allocation-updated', load)
      window.removeEventListener('transaction-added', load)
    }
  }, [load])

  const activeDebts = useMemo(() => debts.filter((d) => d.remaining > 0).sort((a, b) => a.remaining - b.remaining), [debts])
  const paidDebts = useMemo(() => debts.filter((d) => d.remaining <= 0), [debts])
  const totalDebtRemaining = activeDebts.reduce((s, d) => s + d.remaining, 0)
  const totalDebtOrig = debts.reduce((s, d) => s + d.amount, 0)
  const totalDebtPaid = debts.reduce((s, d) => s + Math.min(d.paid, d.amount), 0)
  const debtPct = totalDebtOrig > 0 ? Math.min(100, Math.round((totalDebtPaid / totalDebtOrig) * 100)) : 100

  const holdingsByAcct = useMemo(() => {
    const m = new Map<string, { key: string; label: string; owner: string; value: number; cost: number; holds: Holding[] }>()
    for (const h of holdings) {
      const k = h.account_number
      if (!m.has(k)) m.set(k, { key: k, label: h.account_type, owner: h.owner, value: 0, cost: 0, holds: [] })
      const g = m.get(k)!
      g.value += h.market_value_cad
      g.cost += h.book_value_cad
      g.holds.push(h)
    }
    return [...m.values()].sort((a, b) => b.value - a.value)
  }, [holdings])
  const totalHoldings = holdings.reduce((s, h) => s + h.market_value_cad, 0)
  const totalAssets = assets.reduce((s, a) => s + a.value_cad, 0)
  const totalInvestments = totalHoldings + totalAssets

  const submitReconcile = async (d: Debt) => {
    const val = parseFloat(reconcileDraft[d.id] ?? String(d.remaining))
    if (isNaN(val) || val < 0) { toast('Enter a valid balance.'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/debts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: d.id, reconcile_remaining: val }),
      })
      if (!res.ok) { toast('Could not reconcile.'); return }
      toast(`Updated ${d.name} to ${money(val)}.`)
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setBusy(false) }
  }

  const addDebt = async () => {
    const amt = parseFloat(newDebtAmt)
    if (!newDebtName.trim() || !(amt > 0)) return
    setBusy(true)
    try {
      const res = await fetch('/api/debts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newDebtName.trim(), amount: amt }),
      })
      if (!res.ok) { toast('Could not add debt.'); return }
      setAddingDebt(false); setNewDebtName(''); setNewDebtAmt('')
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setBusy(false) }
  }

  const submitFundEntry = async () => {
    if (!fundAction) return
    const amt = parseFloat(fundAmt)
    if (!(amt > 0)) { toast('Enter an amount.'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_reserve_entry',
          fund_id: fundAction.id,
          kind: fundAction.kind,
          amount: amt,
          note: fundNote.trim() || null,
          entry_date: today(),
        }),
      })
      if (!res.ok) { toast('Could not save.'); return }
      setFundAction(null); setFundAmt(''); setFundNote('')
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setBusy(false) }
  }

  const refreshPrices = async () => {
    setRefreshing(true)
    try {
      const r = await fetch('/api/holdings/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ today: today() }),
      })
      const d = await r.json().catch(() => ({}))
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      toast(r.ok && d.updated ? `Updated ${d.updated} holding${d.updated === 1 ? '' : 's'}.` : 'Showing latest saved prices.')
    } finally { setRefreshing(false) }
  }

  const handleCsvUpload = async (file: File | undefined) => {
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      const lines = text.split(/\r?\n/).filter((l) => l.trim())
      const asOf = text.match(/As of\s+(\d{4}-\d{2}-\d{2})/)?.[1] || today()
      const rows: any[] = []
      const parseLine = (line: string) => {
        const out: string[] = []; let cur = '', q = false
        for (let i = 0; i < line.length; i++) {
          const ch = line[i]
          if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') q = false; else cur += ch }
          else { if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = '' } else cur += ch }
        }
        out.push(cur); return out
      }
      const num = (s: string) => parseFloat((s || '').replace(/[^0-9.\-]/g, '')) || 0
      for (const line of lines) {
        const c = parseLine(line)
        if (c[0] === 'Account Name' || !c[4] || c[0]?.startsWith('As of')) continue
        const mvCur = (c[18] || 'CAD').trim()
        const mv = num(c[17])
        const bookCAD = num(c[13])
        const bookMkt = num(c[15])
        const mvCAD = mvCur !== 'CAD' ? mv * (bookMkt > 0 ? bookCAD / bookMkt : 1.395) : mv
        rows.push({
          account_type: (c[1] || '').trim(),
          account_number: (c[3] || '').split(',')[0].trim(),
          symbol: (c[4] || '').trim(),
          name: (c[7] || '').trim() || null,
          currency: (c[12] || 'CAD').trim(),
          quantity: num(c[9]),
          market_price: num(c[11]),
          book_value_cad: Math.round(bookCAD * 100) / 100,
          market_value_cad: Math.round(mvCAD * 100) / 100,
          as_of: asOf,
        })
      }
      if (!rows.length) { toast('No holdings rows found in CSV.'); return }
      const owner = /henriette|hf/i.test(file.name) ? 'Henriette' : 'Jean'
      const res = await fetch('/api/holdings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner, rows }),
      })
      if (!res.ok) { toast('CSV import failed.'); return }
      toast(`Imported ${rows.length} holdings for ${owner}.`)
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setImporting(false) }
  }

  return (
    <div className="bg-aurora">
      <div className="wrap">
        {confirmNode}{toastNode}
        <header className="top" style={{ marginBottom: 16 }}>
          <NotificationBell />
          <PagePill current="balances" />
          <HeaderNav current="balances" />
        </header>

        <div style={{ display: 'grid', gap: 16 }}>
          {/* 1. Non-Mortgage Debt Platter */}
          <div className="vision-card" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Non-Mortgage Debt</span>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--accent)' }}>
                {totalDebtRemaining <= 0.009
                  ? 'Debt free ✓'
                  : debtFreeMonth
                    ? `Free ${monthShortLabel(debtFreeMonth)} ${debtFreeMonth.slice(0, 4)}`
                    : 'Active'}
              </span>
            </div>

            <div style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              {money0(totalDebtRemaining)} <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 500, color: 'var(--text-muted)' }}>left</span>
            </div>

            <div className="vision-bar-track">
              <div className="vision-bar-fill" style={{ width: `${debtPct}%` }} />
            </div>

            {loading ? (
              <div className="skel skel-row" />
            ) : (
              <div style={{ display: 'grid', gap: 8, marginTop: 4 }}>
                {activeDebts.map((d) => {
                  const open = openDebtId === d.id
                  const eta = payoffMap[d.name.trim().toLowerCase()]
                  return (
                    <div key={d.id} className="vision-row" style={{ display: 'grid', gap: open ? 10 : 0 }}>
                      <button
                        type="button"
                        onClick={() => setOpenDebtId(open ? null : d.id)}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                      >
                        <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {d.name.replace(/^JH Margin - /i, '')}
                        </span>
                        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {money0(d.remaining)}
                          {eta ? <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}> · {monthShortLabel(eta)}</span> : null}
                          <ChevronDown size={13} style={{ color: 'var(--text-muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                        </span>
                      </button>

                      {open && (
                        <div style={{ paddingTop: 8, borderTop: '1px solid var(--border)', display: 'grid', gap: 8 }}>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <input
                              className="vision-input"
                              type="number"
                              step="0.01"
                              value={reconcileDraft[d.id] ?? String(d.remaining)}
                              onChange={(e) => setReconcileDraft((p) => ({ ...p, [d.id]: e.target.value }))}
                              aria-label={`Actual balance for ${d.name}`}
                              style={{ flex: 1, height: 36, fontSize: 'var(--fs-sm)' }}
                            />
                            <button className="vision-cta" disabled={busy} onClick={() => submitReconcile(d)} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>
                              Reconcile
                            </button>
                          </div>
                          {d.history?.slice(0, 5).map((p) => (
                            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                              <span>{p.date}{p.source === 'allocation' ? ' · Payday' : ''}</span>
                              <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{money(p.amount)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              {paidDebts.length > 0 ? (
                <button className="vision-pill" onClick={() => setShowPaidDebts((v) => !v)} style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}>
                  {showPaidDebts ? 'Hide paid off' : `${paidDebts.length} paid off`}
                </button>
              ) : <span />}
              <button className="vision-pill" onClick={() => setAddingDebt((v) => !v)} style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}>
                <Plus size={13} /> Add debt
              </button>
            </div>

            {addingDebt && (
              <div className="vision-row" style={{ display: 'grid', gap: 8 }}>
                <input className="vision-input" placeholder="Debt name" value={newDebtName} onChange={(e) => setNewDebtName(e.target.value)} />
                <input className="vision-input" type="number" step="0.01" placeholder="Balance ($)" value={newDebtAmt} onChange={(e) => setNewDebtAmt(e.target.value)} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="vision-cta" disabled={busy} onClick={addDebt} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>Save</button>
                  <button className="vision-pill" onClick={() => setAddingDebt(false)} style={{ fontSize: 'var(--fs-xs)' }}>Cancel</button>
                </div>
              </div>
            )}

            {showPaidDebts && (
              <div style={{ display: 'grid', gap: 6 }}>
                {paidDebts.map((d) => (
                  <div key={d.id} className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', opacity: 0.7 }}>
                    <span>{d.name.replace(/^JH Margin - /i, '')}</span>
                    <span style={{ color: 'var(--accent)', fontWeight: 600 }}>Paid off ✓</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. Reserves & Bill Accounts Platter */}
          <div className="vision-card" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Reserves (Sinking Funds)</span>
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              {funds.map((f) => {
                const open = openFundId === f.id
                const pct = f.target_amount > 0 ? Math.min(100, Math.max(0, (f.balance / f.target_amount) * 100)) : 0
                return (
                  <div key={f.id} className="vision-row" style={{ display: 'grid', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => setOpenFundId(open ? null : f.id)}
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                    >
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{f.name}</span>
                      <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, flexShrink: 0 }}>
                        {money0(f.balance)} <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>/ {money0(f.target_amount)}</span>
                      </span>
                    </button>
                    <div className="vision-bar-track" style={{ height: 5 }}>
                      <div className="vision-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                    {open && (
                      <div style={{ display: 'grid', gap: 8, paddingTop: 4 }}>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button className="vision-pill" onClick={() => { setFundAction({ id: f.id, kind: 'add' }); setFundAmt(''); setFundNote('') }} style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}>
                            <Plus size={12} /> Add
                          </button>
                          <button className="vision-pill" onClick={() => { setFundAction({ id: f.id, kind: 'spend' }); setFundAmt(''); setFundNote('') }} style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}>
                            <Minus size={12} /> Use
                          </button>
                        </div>
                        {fundAction?.id === f.id && (
                          <div style={{ display: 'grid', gap: 8 }}>
                            <input className="vision-input" type="number" step="0.01" placeholder="Amount ($)" value={fundAmt} onChange={(e) => setFundAmt(e.target.value)} style={{ height: 36, fontSize: 'var(--fs-sm)' }} />
                            <input className="vision-input" placeholder="Note (optional)" value={fundNote} onChange={(e) => setFundNote(e.target.value)} style={{ height: 36, fontSize: 'var(--fs-sm)' }} />
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button className="vision-cta" disabled={busy} onClick={submitFundEntry} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>Save</button>
                              <button className="vision-pill" onClick={() => setFundAction(null)} style={{ fontSize: 'var(--fs-xs)' }}>Cancel</button>
                            </div>
                          </div>
                        )}
                        {(f.entries || []).slice(0, 5).map((e) => (
                          <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                            <span>{e.note || (e.kind === 'add' ? 'Deposit' : 'Draw')} · {e.entry_date}</span>
                            <b style={{ color: e.kind === 'add' ? 'var(--accent)' : 'var(--expense-ink)' }}>
                              {e.kind === 'add' ? '+' : '−'}{money(e.amount)}
                            </b>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {billAccounts.length > 0 && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                  <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Bill Accounts</span>
                  <button className="vision-pill" onClick={() => setBillSheetOpen(true)} style={{ fontSize: 'var(--fs-xs)', padding: '5px 12px' }}>
                    Manage
                  </button>
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {billAccounts.map((acc) => {
                    const accBills = bills.filter((b) => b.account_id === acc.id && b.active !== false)
                    const cyc = accBills.length ? projectCycle(accBills, acc) : null
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => setBillSheetOpen(true)}
                        className="vision-row"
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left', width: '100%' }}
                      >
                        <div>
                          <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{acc.name}</div>
                          <div style={{ fontSize: 'var(--fs-xs)', color: cyc && cyc.short > 0 ? 'var(--warning-ink)' : 'var(--text-muted)' }}>
                            {cyc ? (cyc.short > 0 ? `Short ${money0(cyc.short)} this cycle` : 'Covered') : 'No bills'}
                          </div>
                        </div>
                        <b style={{ fontSize: 'var(--fs-sm)' }}>{money(Number(acc.current_balance) || 0)}</b>
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </div>

          {/* 3. Registered Room & Noah $50K Lifetime RESP Cap */}
          <RegisteredRoomCard person="Household" />

          {/* 4. Investments & Other Assets Platter */}
          <div className="vision-card" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Investments &amp; Assets</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="vision-pill" disabled={refreshing} onClick={refreshPrices} style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}>
                  <RotateCw size={12} style={{ animation: refreshing ? 'spin 0.8s linear infinite' : 'none' }} /> Refresh
                </button>
                <label className="vision-pill" style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px', cursor: 'pointer' }}>
                  <Upload size={12} /> {importing ? 'Importing…' : 'CSV'}
                  <input type="file" accept=".csv" hidden onChange={(e) => handleCsvUpload(e.target.files?.[0])} />
                </label>
              </div>
            </div>

            <div style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              {money0(totalInvestments)}
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              {holdingsByAcct.map((a) => {
                const open = openAcctKey === a.key
                return (
                  <div key={a.key} className="vision-row" style={{ display: 'grid', gap: open ? 8 : 0 }}>
                    <button
                      type="button"
                      onClick={() => setOpenAcctKey(open ? null : a.key)}
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                    >
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{a.owner} · {a.label}</span>
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {money0(a.value)}
                        <ChevronDown size={13} style={{ color: 'var(--text-muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                      </span>
                    </button>
                    {open && (
                      <div style={{ paddingTop: 6, borderTop: '1px solid var(--border)', display: 'grid', gap: 5 }}>
                        {a.holds.map((h) => (
                          <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                            <span><b style={{ color: 'var(--text-primary)' }}>{h.symbol}</b> · {Number(h.quantity).toLocaleString()} units</span>
                            <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>{money0(h.market_value_cad)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
              {assets.map((a) => (
                <div key={a.id} className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--fs-sm)' }}>
                  <span style={{ fontWeight: 600 }}>{a.owner} · {a.name}</span>
                  <b>{money0(a.value_cad)}</b>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* In-Place Bill Accounts Sheet */}
        {billSheetOpen && createPortal(
          <div className="modal-backdrop" onClick={() => setBillSheetOpen(false)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(580px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Bill Accounts</h2>
                <button className="modal-x" onClick={() => setBillSheetOpen(false)}>Done</button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto' }}>
                <BillRunway />
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
    </div>
  )
}
