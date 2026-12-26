'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, CreditCard, Minus, PiggyBank, Plus, RotateCw, TrendingUp, Upload } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import NotificationBell from '@/components/NotificationCenter'
import NetWorthCard from '@/components/NetWorthCard'
import RegisteredRoomCard from '@/components/RegisteredRoomCard'
import { useConfirm, useToast } from '@/components/Feedback'
import { getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { monthShortLabel } from '@/lib/allocations'
import { useLockScroll } from '@/lib/lockScroll'
import { usePrivacy } from '@/lib/privacy'
import { usePageDock, type DockChip } from '@/lib/pageDock'
import { hapticSuccess, hapticTap } from '@/lib/haptics'
import { cleanDebtLabel, emitMoment, pickCelebrationIdea } from '@/lib/moments'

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
interface RoomSummarySlot {
  owner: string
  account_type: 'TFSA' | 'RRSP' | 'RESP'
  lifetime?: {
    lifetime_limit: number
    lifetime_contributed: number
    dial_back_year: number | null
    pct_of_lifetime: number
  } | null
}

type DetailSheet = 'debt' | 'reserves' | 'room' | 'investments' | null

export default function BalancesPage() {
  const { m } = usePrivacy()
  const [debts, setDebts] = useState<Debt[]>([])
  const [payoffMap, setPayoffMap] = useState<Record<string, string>>({})
  const [debtFreeMonth, setDebtFreeMonth] = useState<string | null>(null)
  const [funds, setFunds] = useState<Fund[]>([])
  const [roomSlots, setRoomSlots] = useState<RoomSummarySlot[]>([])
  const [holdings, setHoldings] = useState<Holding[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [holdingsAsOf, setHoldingsAsOf] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [activeSheet, setActiveSheet] = useState<DetailSheet>(null)
  const [openDebtId, setOpenDebtId] = useState<string | null>(null)
  const [showPaidDebts, setShowPaidDebts] = useState(false)
  const [addingDebt, setAddingDebt] = useState(false)
  const [newDebtName, setNewDebtName] = useState('')
  const [newDebtAmt, setNewDebtAmt] = useState('')
  const [reconcileDraft, setReconcileDraft] = useState<Record<string, string>>({})
  const [payDraft, setPayDraft] = useState<Record<string, string>>({})

  const [openFundId, setOpenFundId] = useState<string | null>(null)
  const [fundAction, setFundAction] = useState<{ id: string; kind: 'add' | 'spend' } | null>(null)
  const [fundAmt, setFundAmt] = useState('')
  const [fundNote, setFundNote] = useState('')

  const [openAcctKey, setOpenAcctKey] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const { confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  useLockScroll(activeSheet !== null)

  const load = useCallback(async () => {
    const [d, a, f, h, r] = await Promise.all([
      getJSON('/api/debts').catch(() => []),
      getJSON('/api/allocations').catch(() => null),
      getJSON('/api/sinking-funds').catch(() => null),
      getJSON('/api/holdings').catch(() => null),
      getJSON('/api/registered-room?year=2027').catch(() => null),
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
    if (h && !h.error) {
      setHoldingsAsOf(h.asOf || null)
      setHoldings((h.rows || []).map((row: any) => ({ ...row, market_value_cad: Number(row.market_value_cad) || 0, book_value_cad: Number(row.book_value_cad) || 0 })))
      setAssets((h.assets || []).map((x: any) => ({ ...x, value_cad: Number(x.value_cad) || 0 })))
    }
    if (r && !r.error && Array.isArray(r.slots)) setRoomSlots(r.slots)
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('allocation-updated', load)
    window.addEventListener('transaction-added', load)
    window.addEventListener('app-refresh', load)
    return () => {
      window.removeEventListener('allocation-updated', load)
      window.removeEventListener('transaction-added', load)
      window.removeEventListener('app-refresh', load)
    }
  }, [load])

  const activeDebts = useMemo(() => debts.filter((d) => d.remaining > 0).sort((a, b) => a.remaining - b.remaining), [debts])
  const paidDebts = useMemo(() => debts.filter((d) => d.remaining <= 0), [debts])
  const totalDebtRemaining = activeDebts.reduce((s, d) => s + d.remaining, 0)
  const totalDebtOrig = debts.reduce((s, d) => s + d.amount, 0)
  const totalDebtPaid = debts.reduce((s, d) => s + Math.min(d.paid, d.amount), 0)
  const debtPct = totalDebtOrig > 0 ? Math.min(100, Math.round((totalDebtPaid / totalDebtOrig) * 100)) : 100

  const totalReserveSaved = funds.reduce((s, f) => s + f.balance, 0)
  const totalReserveTarget = funds.reduce((s, f) => s + f.target_amount, 0)
  const reservePct = totalReserveTarget > 0 ? Math.min(100, Math.max(0, Math.round((totalReserveSaved / totalReserveTarget) * 100))) : 0

  const respSlot = useMemo(() => roomSlots.find((s) => s.account_type === 'RESP' && s.lifetime), [roomSlots])
  const lifetimeContributed = respSlot?.lifetime?.lifetime_contributed ?? 0
  const lifetimeLimit = respSlot?.lifetime?.lifetime_limit ?? 50000
  const lifetimePct = respSlot?.lifetime?.pct_of_lifetime ?? 0
  const dialBackYear = respSlot?.lifetime?.dial_back_year ?? null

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

  const openSheet = (sheet: DetailSheet) => {
    hapticTap()
    setActiveSheet(sheet)
  }

  const submitDebtPayment = async (d: Debt) => {
    const amt = parseFloat(payDraft[d.id] || '')
    if (!(amt > 0)) { toast('Enter a payment amount.'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: today(),
          type: 'expense',
          category: 'Debt Repayment',
          description: d.name,
          amount: amt,
        }),
      })
      if (!res.ok) { toast('Could not log payment.'); return }
      const cleanName = cleanDebtLabel(d.name)
      const left = Math.max(0, d.remaining - amt)
      setPayDraft((p) => ({ ...p, [d.id]: '' }))
      hapticSuccess()
      if (left <= 0.009) {
        emitMoment({
          kind: 'celebrate',
          title: `${cleanName} is paid off!`,
          body: `${money(amt)} logged — crossed off your list for good.`,
          suggestion: pickCelebrationIdea(d.name, activeDebts.length === 1),
        })
      } else {
        emitMoment({
          kind: 'encourage',
          title: 'Payment logged',
          body: `${money(amt)} sent toward ${cleanName} — ${money(left)} left.`,
        })
      }
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      window.dispatchEvent(new CustomEvent('transaction-added'))
    } finally { setBusy(false) }
  }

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
      const cleanName = cleanDebtLabel(d.name)
      if (d.remaining > 0 && val === 0) {
        hapticSuccess()
        emitMoment({
          kind: 'celebrate',
          title: `${cleanName} is paid off!`,
          body: 'Balance reconciled to $0 — crossed off your list for good.',
          suggestion: pickCelebrationIdea(d.name, activeDebts.length === 1),
        })
      } else if (val < d.remaining) {
        hapticSuccess()
        emitMoment({
          kind: 'encourage',
          title: 'Balance updated',
          body: `${money(d.remaining - val)} knocked off ${cleanName} — steady progress forward.`,
        })
      } else {
        toast(`Updated ${cleanName} to ${money(val)}.`)
      }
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
      hapticSuccess()
      setAddingDebt(false); setNewDebtName(''); setNewDebtAmt('')
      await load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setBusy(false) }
  }

  const submitFundEntry = async () => {
    if (!fundAction) return
    const amt = parseFloat(fundAmt)
    if (!(amt > 0)) { toast('Enter an amount.'); return }
    const fundName = funds.find((f) => f.id === fundAction.id)?.name || 'reserve'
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
      if (fundAction.kind === 'add') {
        hapticSuccess()
        emitMoment({
          kind: 'encourage',
          title: 'Reserve strengthened',
          body: `Added ${money(amt)} to ${fundName} — future expenses already covered.`,
        })
      } else {
        toast(`Logged ${money(amt)} used from ${fundName}.`)
      }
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

  // ── Context-aware dock ───────────────────────────────────────────────────
  const priceAgeDays = holdingsAsOf
    ? Math.max(0, Math.round((Date.parse(today()) - Date.parse(holdingsAsOf)) / 86400000))
    : null
  const pricesStale = priceAgeDays != null && priceAgeDays >= 3
  // A reserve that has been drawn down to nothing (or below). Never-funded reserves aren't flagged.
  const lowFunds = funds.filter((f) => f.balance < 0 || (f.saved > 0 && f.balance <= 0))
  const attention: DockChip[] = []
  if (lowFunds.length) {
    attention.push({
      label: lowFunds.length === 1 ? `${lowFunds[0].name} is empty` : `${lowFunds.length} reserves are empty`,
      onClick: () => { setOpenFundId(lowFunds[0].id); openSheet('reserves') },
    })
  }
  const dockChip: DockChip | null = attention.length
    ? attention.length === 1 ? attention[0] : { label: `${attention.length} need attention`, onClick: attention[0].onClick }
    : null

  usePageDock('balances', {
    primary: pricesStale
      ? { key: 'sync', label: `Sync prices · ${priceAgeDays}d old`, Icon: RotateCw, onClick: refreshPrices, busy: refreshing, attention: true }
      : loading || activeDebts.length > 0
        ? { key: 'debt', label: 'Pay debt', Icon: CreditCard, onClick: () => openSheet('debt') }
        : { key: 'reserve', label: 'Add to reserve', Icon: PiggyBank, onClick: () => openSheet('reserves') },
    actions: [
      { key: 'reserves', label: 'Reserves', Icon: PiggyBank, onClick: () => openSheet('reserves') },
      { key: 'investments', label: 'Investments', Icon: TrendingUp, onClick: () => openSheet('investments') },
    ],
    chip: dockChip,
  })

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
        body: JSON.stringify({ uploader: owner, rows }),
      })
      if (!res.ok) { toast('CSV import failed.'); return }
      hapticSuccess()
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
          <div />
          <HeaderNav current="balances" />
        </header>

        {/* Net worth leads Balances; then 4 compact tap-in summary cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
          <NetWorthCard />
          {/* 1. Non-Mortgage Debt */}
          <button
            type="button"
            className="vision-card vision-tap-card"
            onClick={() => openSheet('debt')}
            style={{ padding: '15px 18px', gap: 9 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Non-Mortgage Debt</span>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                {totalDebtRemaining <= 0.009
                  ? 'Debt free ✓'
                  : debtFreeMonth
                    ? `Free ${monthShortLabel(debtFreeMonth)} ${debtFreeMonth.slice(0, 4)}`
                    : 'Active'}
                <ChevronRight size={15} />
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
              <div style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>
                {loading ? '—' : m(money0(totalDebtRemaining))}{' '}
                <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 500, color: 'var(--text-muted)' }}>left</span>
              </div>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 600 }}>{debtPct}% paid</span>
            </div>
            <div className="vision-bar-track" style={{ height: 6 }}>
              <div className="vision-bar-fill" style={{ width: `${debtPct}%` }} />
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {activeDebts.length > 0
                ? `${activeDebts.length} active · next: ${cleanDebtLabel(activeDebts[0].name)} (${m(money0(activeDebts[0].remaining))})`
                : 'All non-mortgage debt cleared'}
            </div>
          </button>

          {/* 2. Reserves */}
          <button
            type="button"
            className="vision-card vision-tap-card"
            onClick={() => openSheet('reserves')}
            style={{ padding: '15px 18px', gap: 9 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Reserves</span>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                {funds.length} buckets
                <ChevronRight size={15} />
              </span>
            </div>
            <div style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              {loading ? '—' : m(money0(totalReserveSaved))}{' '}
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 500, color: 'var(--text-muted)' }}>
                / {m(money0(totalReserveTarget))}
              </span>
            </div>
            <div className="vision-bar-track" style={{ height: 6 }}>
              <div className="vision-bar-fill" style={{ width: `${reservePct}%` }} />
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              Emergency · Home · Travel · Gifts
            </div>
          </button>

          {/* 3. Contribution Room */}
          <button
            type="button"
            className="vision-card vision-tap-card"
            onClick={() => openSheet('room')}
            style={{ padding: '15px 18px', gap: 9 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Contribution Room</span>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                2027 &amp; RESP
                <ChevronRight size={15} />
              </span>
            </div>
            <div style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-secondary)', marginRight: 6 }}>Noah RESP</span>
              {loading ? '—' : m(money0(lifetimeContributed))}{' '}
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 500, color: 'var(--text-muted)' }}>
                / {lifetimeLimit === 50000 ? '$50K' : m(money0(lifetimeLimit))}
              </span>
            </div>
            <div className="vision-bar-track" style={{ height: 6 }}>
              <div className="vision-bar-fill" style={{ width: `${lifetimePct}%` }} />
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              TFSA &amp; RRSP room{dialBackYear ? ` · dial back RESP by ${dialBackYear}` : ' · CESG tracked'}
            </div>
          </button>

          {/* 4. Investments & Assets */}
          <button
            type="button"
            className="vision-card vision-tap-card"
            onClick={() => openSheet('investments')}
            style={{ padding: '15px 18px', gap: 9 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Investments &amp; Assets</span>
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                {holdingsByAcct.length} accounts
                <ChevronRight size={15} />
              </span>
            </div>
            <div style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              {loading ? '—' : m(money0(totalInvestments))}
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              {m(money0(totalHoldings))} portfolio · {m(money0(totalAssets))} options &amp; assets
            </div>
          </button>
        </div>

        {/* Detail Sheet 1: Non-Mortgage Debt */}
        {activeSheet === 'debt' && createPortal(
          <div className="modal-backdrop" onClick={() => setActiveSheet(null)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Non-Mortgage Debt</h2>
                <button className="modal-x" onClick={() => setActiveSheet(null)}>Done</button>
              </div>

              <div className="modal-scroll-body" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
                <div className="vision-row" style={{ display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700 }}>
                      {m(money0(totalDebtRemaining))} <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 500, color: 'var(--text-muted)' }}>left</span>
                    </span>
                    <span className="liquid-badge income">
                      {totalDebtRemaining <= 0.009
                        ? 'Debt free ✓'
                        : debtFreeMonth
                          ? `Free ${monthShortLabel(debtFreeMonth)} ${debtFreeMonth.slice(0, 4)}`
                          : 'Active'}
                    </span>
                  </div>
                  <div className="vision-bar-track" style={{ height: 6 }}>
                    <div className="vision-bar-fill" style={{ width: `${debtPct}%` }} />
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 8 }}>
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
                            {cleanDebtLabel(d.name)}
                          </span>
                          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {m(money0(d.remaining))}
                            {eta ? <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}> · {monthShortLabel(eta)}</span> : null}
                            <ChevronDown size={13} style={{ color: 'var(--text-muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                          </span>
                        </button>

                        {open && (
                          <div style={{ paddingTop: 8, borderTop: '1px solid var(--border)', display: 'grid', gap: 9 }}>
                            <div style={{ display: 'grid', gap: 4 }}>
                              <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)' }}>
                                Send / log payment
                              </span>
                              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                <div style={{ position: 'relative', flex: 1 }}>
                                  <span style={{ position: 'absolute', left: 10, top: 8.5, fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 600 }}>$</span>
                                  <input
                                    className="vision-input"
                                    type="number"
                                    step="0.01"
                                    placeholder={d.name.toLowerCase().includes('jacqueville') ? 'e.g. 600' : 'Amount'}
                                    value={payDraft[d.id] ?? ''}
                                    onChange={(e) => setPayDraft((p) => ({ ...p, [d.id]: e.target.value }))}
                                    aria-label={`Payment amount for ${d.name}`}
                                    style={{ height: 36, paddingLeft: 22, fontSize: 'var(--fs-sm)' }}
                                  />
                                </div>
                                <button className="vision-cta" disabled={busy} onClick={() => submitDebtPayment(d)} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>
                                  Log payment
                                </button>
                              </div>
                            </div>

                            <div style={{ display: 'grid', gap: 4 }}>
                              <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)' }}>
                                Or set exact remaining balance
                              </span>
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
                                <button className="vision-pill" disabled={busy} onClick={() => submitReconcile(d)} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>
                                  Reconcile
                                </button>
                              </div>
                            </div>

                            {d.history?.slice(0, 5).map((p) => (
                              <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                                <span>{p.date}{p.source === 'allocation' ? ' · Payday' : ''}</span>
                                <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{m(money(p.amount))}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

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
                      <div key={d.id} className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', opacity: 0.72 }}>
                        <span>{cleanDebtLabel(d.name)}</span>
                        <span style={{ color: 'var(--accent)', fontWeight: 600 }}>Paid off ✓</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Detail Sheet 2: Reserves */}
        {activeSheet === 'reserves' && createPortal(
          <div className="modal-backdrop" onClick={() => setActiveSheet(null)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Reserves</h2>
                <button className="modal-x" onClick={() => setActiveSheet(null)}>Done</button>
              </div>

              <div className="modal-scroll-body" style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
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
                          {m(money0(f.balance))} <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>/ {m(money0(f.target_amount))}</span>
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
                                {m(`${e.kind === 'add' ? '+' : '−'}${money(e.amount)}`)}
                              </b>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Detail Sheet 3: Contribution Room */}
        {activeSheet === 'room' && createPortal(
          <div className="modal-backdrop" onClick={() => setActiveSheet(null)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Contribution Room</h2>
                <button className="modal-x" onClick={() => setActiveSheet(null)}>Done</button>
              </div>
              <div className="modal-scroll-body">
                <RegisteredRoomCard person="Household" embedded />
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Detail Sheet 4: Investments & Assets */}
        {activeSheet === 'investments' && createPortal(
          <div className="modal-backdrop" onClick={() => setActiveSheet(null)}>
            <div className="modal-card glass modal-tall" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Investments &amp; Assets</h2>
                <button className="modal-x" onClick={() => setActiveSheet(null)}>Done</button>
              </div>
              <div style={{ flexShrink: 0, display: 'flex', gap: 6, alignItems: 'center', marginBottom: 14 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button className="vision-pill" disabled={refreshing} onClick={refreshPrices} style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}>
                    <RotateCw size={12} style={{ animation: refreshing ? 'spin 0.8s linear infinite' : 'none' }} /> Refresh
                  </button>
                  <label className="vision-pill" style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px', cursor: 'pointer' }}>
                    <Upload size={12} /> {importing ? 'Importing…' : 'CSV'}
                    <input type="file" accept=".csv" hidden onChange={(e) => handleCsvUpload(e.target.files?.[0])} />
                  </label>
                </div>
              </div>

              <div className="modal-scroll-body" style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
                <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Total</span>
                  <span style={{ fontSize: 'var(--fs-card)', fontWeight: 700, letterSpacing: '-0.03em' }}>{m(money0(totalInvestments))}</span>
                </div>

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
                          {m(money0(a.value))}
                          <ChevronDown size={13} style={{ color: 'var(--text-muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                        </span>
                      </button>
                      {open && (
                        <div style={{ paddingTop: 6, borderTop: '1px solid var(--border)', display: 'grid', gap: 5 }}>
                          {a.holds.map((h) => (
                            <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                              <span><b style={{ color: 'var(--text-primary)' }}>{h.symbol}</b> · {Number(h.quantity).toLocaleString()} units</span>
                              <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>{m(money0(h.market_value_cad))}</span>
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
                    <b>{m(money0(a.value_cad))}</b>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
    </div>
  )
}
