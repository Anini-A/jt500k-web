'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  Pencil,
  PiggyBank,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  AlertTriangle,
  ArrowRightLeft,
} from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { useConfirm, useToast } from './Feedback'
import SinkingFundsCard from './SinkingFundsCard'
import BillRunway from './BillRunway'
import {
  addMonthsYM,
  computeCycleProposal,
  monthLongLabel,
  monthShortLabel,
  round2,
  shortDateLabel,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type CycleProposal,
  type DebtBalance,
  type PaydayCycle,
  type PaydayRunRecord,
  type TransferLine,
} from '@/lib/allocations'

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

const inp: React.CSSProperties = {
  height: 42,
  padding: '0 12px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--border)',
  background: 'var(--surface-1)',
  color: 'var(--text-primary)',
  fontSize: 'var(--fs-base)',
  width: '100%',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
}

type View = 'payday' | 'plan' | 'reserves'

interface AllocResponse {
  today: string
  month: string
  year: string
  phase: AllocationPhase
  streams: AllocationStream[]
  planItems: AllocationPlanItem[]
  funds: { id: string; name: string; target_amount: number; balance: number }[]
  debts: DebtBalance[]
  cycles: { cycle: PaydayCycle; run: PaydayRunRecord | null; proposal: CycleProposal }[]
  upNext: { cycle: PaydayCycle; proposal: CycleProposal } | null
  yearCompletion: {
    month: string
    funded_count: number
    total_cycles: number
    has_bonus: boolean
    actual_income: number
    cycles: { cycle_key: string; short_label: string; role: string; funded: boolean; is_bonus: boolean; pay_date: string }[]
  }[]
  debtProjection: {
    total_remaining: number
    debt_free_month: string | null
    debts: { name: string; starting_remaining: number; payoff_month: string | null }[]
    monthly_unlocked: number
    h2_unlocked_estimate: number
    bonus_months_in_year: string[]
  }
  benchmarksByCategory: Record<string, number>
  radar: { id: string; tone: 'good' | 'info' | 'warn'; title: string; detail: string }[]
  monthSummary: {
    funded_cycles: number
    total_cycles: number
    funded_living: number
    funded_debt: number
    funded_wealth: number
    funded_income: number
  }
}

export default function PaydayWorkspace() {
  const sp = useSearchParams()
  const initialView = (sp.get('view') === 'plan' || sp.get('view') === 'reserves' ? sp.get('view') : 'payday') as View
  const initialMonth = sp.get('month') && /^\d{4}-\d{2}$/.test(sp.get('month')!) ? sp.get('month')! : ''
  const initialCycle = sp.get('cycle') || ''

  const [view, setView] = useState<View>(initialView)
  const [month, setMonth] = useState<string>(initialMonth || '2027-01')
  const [data, setData] = useState<AllocResponse | null>(() => cachedValue<AllocResponse>(`/api/allocations?month=${initialMonth || '2027-01'}`) ?? cachedValue<AllocResponse>('/api/allocations'))
  const [loading, setLoading] = useState(!data)
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>(initialCycle)
  const [payInput, setPayInput] = useState<string>('')
  const [checkedBuckets, setCheckedBuckets] = useState<Set<string>>(new Set())
  const [openBucket, setOpenBucket] = useState<string | null>(null)
  const [editBucketAmt, setEditBucketAmt] = useState<Record<string, string>>({})
  const [editingRun, setEditingRun] = useState(false)
  const [busy, setBusy] = useState(false)
  const [planPhaseView, setPlanPhaseView] = useState<AllocationPhase>('phase1')
  const [editingItem, setEditingItem] = useState<Partial<AllocationPlanItem> | 'new' | null>(null)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()

  const load = useCallback(async (targetMonth = month) => {
    const d = await getJSON(`/api/allocations?month=${targetMonth}`).catch(() => null)
    if (d && !d.error) {
      setData(d)
      setPlanPhaseView(d.phase)
      if (!selectedCycleKey) {
        const preferred = initialCycle && d.cycles.some((c: any) => c.cycle.cycle_key === initialCycle)
          ? initialCycle
          : (d.upNext && d.upNext.cycle.month === d.month
            ? d.upNext.cycle.cycle_key
            : (d.cycles.find((c: any) => !c.run)?.cycle.cycle_key ?? d.cycles[0]?.cycle.cycle_key ?? ''))
        setSelectedCycleKey(preferred)
      }
    }
    setLoading(false)
  }, [month, selectedCycleKey, initialCycle])

  useEffect(() => {
    load(month)
  }, [month]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onUpdate = () => load(month)
    window.addEventListener('allocation-updated', onUpdate)
    return () => window.removeEventListener('allocation-updated', onUpdate)
  }, [load, month])

  const activeCycleView = useMemo(() => {
    if (!data?.cycles?.length) return null
    return data.cycles.find((c) => c.cycle.cycle_key === selectedCycleKey) ?? data.cycles[0]
  }, [data, selectedCycleKey])

  // Sync pay input and bucket checkboxes when switching cycles
  useEffect(() => {
    if (!activeCycleView) return
    const amt = activeCycleView.run ? activeCycleView.run.actual_income : activeCycleView.cycle.default_amount
    setPayInput(String(amt))
    setEditBucketAmt({})
    setEditingRun(false)
    setOpenBucket(null)
    if (activeCycleView.run) {
      setCheckedBuckets(new Set(activeCycleView.proposal.buckets.map((b) => b.bucket)))
    } else {
      setCheckedBuckets(new Set())
    }
  }, [activeCycleView?.cycle.month, activeCycleView?.cycle.cycle_key, activeCycleView?.run?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Recompute proposal live as user edits actual paycheque amount!
  const liveProposal = useMemo<CycleProposal | null>(() => {
    if (!data || !activeCycleView) return null
    const income = Math.max(0, round2(parseFloat(payInput) || 0))
    // Use server-adjusted debt balances (so H2 reflects H1 if H1 is unfunded)
    const debtsForCycle: DebtBalance[] = activeCycleView.cycle.role === 'goals' && !activeCycleView.run
      ? (() => {
          const working = data.debts.map((d) => ({ ...d }))
          for (const cv of data.cycles) {
            if (cv.cycle.cycle_key === activeCycleView.cycle.cycle_key) break
            if (!cv.run && cv.cycle.role === 'goals') {
              for (const t of cv.proposal.transfers) {
                if (!t.debt_name) continue
                const d = working.find((x) => x.name.trim().toLowerCase() === t.debt_name!.trim().toLowerCase())
                if (d) d.remaining = round2(Math.max(0, d.remaining - t.amount))
              }
            }
          }
          return working
        })()
      : data.debts

    return computeCycleProposal({
      cycle: activeCycleView.cycle,
      actualIncome: income,
      planItems: data.planItems,
      phase: data.phase,
      debts: debtsForCycle,
    })
  }, [data, activeCycleView, payInput])

  const isLockedFunded = !!activeCycleView?.run && !editingRun

  const toggleBucketCheck = (bucket: string) => {
    setCheckedBuckets((prev) => {
      const next = new Set(prev)
      if (next.has(bucket)) next.delete(bucket)
      else next.add(bucket)
      return next
    })
  }

  const handleConfirmCycle = async () => {
    if (!activeCycleView || !liveProposal) return
    const income = Math.max(0, round2(parseFloat(payInput) || 0))
    if (income <= 0) { toast('Enter the actual paycheque amount first.'); return }

    // Apply any manual per-bucket amount override proportionally to that bucket's lines
    const finalTransfers: TransferLine[] = []
    for (const b of liveProposal.buckets) {
      const overrideStr = editBucketAmt[b.bucket]
      if (overrideStr !== undefined && overrideStr.trim() !== '' && !isNaN(Number(overrideStr))) {
        const targetAmt = Math.max(0, round2(Number(overrideStr)))
        const ratio = b.amount > 0 ? targetAmt / b.amount : 1
        let assigned = 0
        b.items.forEach((it, idx) => {
          const isLast = idx === b.items.length - 1
          const amt = isLast ? round2(Math.max(0, targetAmt - assigned)) : round2(it.amount * ratio)
          assigned += amt
          if (amt > 0) finalTransfers.push({ ...it, amount: amt })
        })
      } else {
        finalTransfers.push(...b.items)
      }
    }

    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_cycle',
          month: activeCycleView.cycle.month,
          cycle_key: activeCycleView.cycle.cycle_key,
          stream_key: activeCycleView.cycle.stream_key,
          pay_date: activeCycleView.cycle.pay_date,
          actual_income: income,
          transfers: finalTransfers,
        }),
      })
      if (!res.ok) {
        toast((await res.json().catch(() => ({}))).error || 'Could not confirm transfers.')
        return
      }
      toast(`${activeCycleView.cycle.short_label} funded & recorded!`)
      setEditingRun(false)
      await load(month)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      window.dispatchEvent(new CustomEvent('transaction-added'))
    } finally {
      setBusy(false)
    }
  }

  const handleUndoRun = () => {
    if (!activeCycleView?.run?.id) return
    confirm({
      title: `Undo ${activeCycleView.cycle.short_label}?`,
      message: 'Reverses its debt & reserve updates cleanly so you can re-enter it anytime.',
      run: async () => {
        setBusy(true)
        try {
          const res = await fetch('/api/allocations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'undo_cycle', id: activeCycleView.run!.id }),
          })
          if (!res.ok) { toast('Could not undo run.'); return }
          toast('Cycle reverted to pending.')
          await load(month)
          window.dispatchEvent(new CustomEvent('allocation-updated'))
          window.dispatchEvent(new CustomEvent('transaction-added'))
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const handleSetPhase = async (next: AllocationPhase) => {
    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_phase', phase: next }),
      })
      if (!res.ok) { toast('Could not switch phase.'); return }
      toast(next === 'phase2' ? 'Phase 2 (Wealth Surge) activated!' : 'Switched back to Phase 1 (Debt Attack).')
      await load(month)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveItem = async (item: Partial<AllocationPlanItem>) => {
    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upsert_item', item }),
      })
      if (!res.ok) { toast((await res.json().catch(() => ({}))).error || 'Could not save line.'); return }
      setEditingItem(null)
      toast('Plan updated.')
      await load(month)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteItem = (it: AllocationPlanItem) => {
    confirm({
      title: `Remove “${it.name}”?`,
      message: 'Future payday proposals will no longer include this line. Past funded runs are unchanged.',
      run: async () => {
        const res = await fetch('/api/allocations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_item', id: it.id }),
        })
        if (!res.ok) { toast('Could not delete.'); return }
        setEditingItem(null)
        await load(month)
        window.dispatchEvent(new CustomEvent('allocation-updated'))
      },
    })
  }

  const switchMonth = (delta: number) => {
    const next = addMonthsYM(month, delta)
    if (next < '2027-01') return
    setSelectedCycleKey('')
    setMonth(next)
  }

  if (loading && !data) {
    return (
      <div className="liquid-card">
        <div className="skel skel-bar" style={{ width: '40%', marginBottom: 14 }} />
        {[0, 1, 2, 3].map((i) => <div key={i} className="skel skel-row" />)}
      </div>
    )
  }
  if (!data) {
    return <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>Could not load allocation plan.</div>
  }

  // Group plan items by category for the 2027 Plan tab
  const visiblePlanItems = data.planItems.filter((p) => p.phase === 'all' || p.phase === planPhaseView)
  const planByCat = new Map<string, AllocationPlanItem[]>()
  for (const it of visiblePlanItems) {
    const arr = planByCat.get(it.category) || []
    arr.push(it)
    planByCat.set(it.category, arr)
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {confirmNode}{toastNode}

      {/* Top 3-way Liquid Glass sub-view switch */}
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <div className="liquid-seg" role="tablist" aria-label="Payday workspace views">
          <button className={view === 'payday' ? 'active' : ''} onClick={() => setView('payday')}>
            <CalendarCheck2 size={15} /> Payday Split
          </button>
          <button className={view === 'plan' ? 'active' : ''} onClick={() => setView('plan')}>
            <Layers size={15} /> 2027 Plan
          </button>
          <button className={view === 'reserves' ? 'active' : ''} onClick={() => setView('reserves')}>
            <PiggyBank size={15} /> Reserves &amp; Bills
          </button>
        </div>
      </div>

      {/* ──────────────── VIEW 1: PAYDAY SPLIT ──────────────── */}
      {view === 'payday' && activeCycleView && liveProposal && (
        <>
          {/* Month Switcher */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <button
              className="chip"
              disabled={month <= '2027-01'}
              onClick={() => switchMonth(-1)}
              aria-label="Previous month"
              style={{ padding: '7px 10px', opacity: month <= '2027-01' ? 0.35 : 1 }}
            >
              <ChevronLeft size={16} />
            </button>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 'var(--fs-title)', fontWeight: 800, letterSpacing: '-0.02em' }}>
                {monthLongLabel(month)}
              </div>
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                {data.monthSummary.funded_cycles} of {data.monthSummary.total_cycles} paydays funded
                {data.phase === 'phase2' ? ' · Phase 2 Wealth Surge' : ' · Phase 1 Debt Attack'}
              </div>
            </div>
            <button
              className="chip"
              onClick={() => switchMonth(1)}
              aria-label="Next month"
              style={{ padding: '7px 10px' }}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          {/* Horizontal Cycle Pills */}
          <div className="chip-scroll" style={{ paddingBottom: 4 }}>
            {data.cycles.map((cv) => {
              const active = cv.cycle.cycle_key === activeCycleView.cycle.cycle_key
              const funded = !!cv.run
              return (
                <button
                  key={cv.cycle.cycle_key}
                  onClick={() => setSelectedCycleKey(cv.cycle.cycle_key)}
                  className={`chip ${active ? 'chip-active' : ''}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit', padding: '8px 14px' }}
                >
                  {funded && <CheckCircle2 size={14} color="var(--income)" />}
                  {cv.cycle.is_bonus_paycheque && !funded && <Sparkles size={13} color="var(--income)" />}
                  <span>{cv.cycle.short_label}</span>
                  <span style={{ fontSize: 'var(--fs-2xs)', opacity: 0.72 }}>{shortDateLabel(cv.cycle.pay_date)}</span>
                </button>
              )
            })}
          </div>

          {/* Hero Paycheque Input Capsule */}
          <div className="liquid-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 800, letterSpacing: '-0.02em' }}>
                  {activeCycleView.cycle.label}
                </div>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 2 }}>
                  Pay date: {shortDateLabel(activeCycleView.cycle.pay_date)} · Covers {activeCycleView.cycle.coverage_label}
                </div>
              </div>
              <span className={`liquid-badge ${isLockedFunded ? 'income' : liveProposal.shortfall > 0 ? 'warning' : activeCycleView.cycle.is_bonus_paycheque ? 'income' : 'accent'}`}>
                {isLockedFunded ? '✓ Funded' : liveProposal.shortfall > 0 ? 'Shortfall' : activeCycleView.cycle.is_bonus_paycheque ? 'Bonus 3rd Pay' : 'Proposed'}
              </span>
            </div>

            <div className="liquid-well" style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <div>
                <div className="stat-label" style={{ fontSize: 10 }}>
                  {isLockedFunded ? 'Confirmed paycheque' : 'Enter actual paycheque landed'}
                </div>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
                  Transfers auto-balance below.
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 'var(--fs-card)', fontWeight: 700, color: 'var(--text-muted)' }}>$</span>
                <input
                  type="number"
                  step="0.01"
                  disabled={isLockedFunded}
                  value={payInput}
                  onChange={(e) => setPayInput(e.target.value)}
                  aria-label="Actual paycheque amount"
                  style={{
                    width: 150,
                    height: 48,
                    padding: '0 12px',
                    borderRadius: 'var(--radius-md)',
                    border: isLockedFunded ? '1px solid transparent' : '1px solid var(--accent)',
                    background: isLockedFunded ? 'transparent' : 'var(--surface-1)',
                    color: 'var(--text-primary)',
                    fontSize: 'var(--fs-card)',
                    fontWeight: 800,
                    letterSpacing: '-0.03em',
                    fontFamily: 'inherit',
                    textAlign: 'right',
                  }}
                />
              </div>
            </div>

            {/* Status Headline Banner */}
            <div
              style={{
                marginTop: 12,
                padding: '10px 14px',
                borderRadius: 'var(--radius-md)',
                background: liveProposal.shortfall > 0
                  ? 'var(--warning-soft)'
                  : liveProposal.phase2_ready
                    ? 'var(--income-soft)'
                    : 'color-mix(in srgb, var(--accent-soft) 55%, transparent)',
                color: liveProposal.shortfall > 0
                  ? 'var(--warning-ink)'
                  : liveProposal.phase2_ready
                    ? 'var(--income-ink)'
                    : 'var(--accent-ink)',
                fontSize: 'var(--fs-sm)',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              {liveProposal.shortfall > 0 ? <AlertTriangle size={16} /> : <ArrowRightLeft size={16} />}
              <span>{liveProposal.headline_note}</span>
            </div>

            {liveProposal.phase2_ready && data.phase === 'phase1' && (
              <button
                className="liquid-cta emerald"
                disabled={busy}
                onClick={() => handleSetPhase('phase2')}
                style={{ marginTop: 12, width: '100%' }}
              >
                <Sparkles size={16} /> Debt-Free! Activate Phase 2 (Wealth Surge)
              </button>
            )}
          </div>

          {/* Account Transfer Recipe — Bucket Tiles */}
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
              <span className="hdr-label">Where to transfer ({liveProposal.buckets.length} bucket{liveProposal.buckets.length !== 1 ? 's' : ''})</span>
              {!isLockedFunded && (
                <button
                  onClick={() => {
                    const all = liveProposal.buckets.map((b) => b.bucket)
                    setCheckedBuckets(checkedBuckets.size === all.length ? new Set() : new Set(all))
                  }}
                  style={{ background: 'none', border: 'none', color: 'var(--accent)', fontSize: 'var(--fs-xs)', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  {checkedBuckets.size === liveProposal.buckets.length ? 'Clear checks' : 'Check all'}
                </button>
              )}
            </div>

            {liveProposal.buckets.map((b) => {
              const checked = checkedBuckets.has(b.bucket) || isLockedFunded
              const expanded = openBucket === b.bucket
              const displayVal = editBucketAmt[b.bucket] !== undefined ? editBucketAmt[b.bucket] : String(b.amount)
              const hasOverride = editBucketAmt[b.bucket] !== undefined && editBucketAmt[b.bucket].trim() !== '' && Number(editBucketAmt[b.bucket]) !== b.amount

              return (
                <div key={b.bucket} className={`bucket-tile ${checked ? 'checked' : ''}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <button
                      onClick={() => !isLockedFunded && toggleBucketCheck(b.bucket)}
                      aria-label={`Mark ${b.bucket} transferred`}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: '50%',
                        border: checked ? 'none' : '2px solid var(--border)',
                        background: checked ? 'var(--income)' : 'var(--surface-1)',
                        color: '#fff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: isLockedFunded ? 'default' : 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      {checked && <Check size={16} strokeWidth={3} />}
                    </button>

                    <button
                      onClick={() => setOpenBucket(expanded ? null : b.bucket)}
                      style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', color: 'inherit', fontFamily: 'inherit' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 800, fontSize: 'var(--fs-md)' }}>{b.bucket}</span>
                        {b.is_flex && <span className="liquid-badge income" style={{ fontSize: 10 }}>Flex valve</span>}
                        {b.debt_name && <span className="liquid-badge warning" style={{ fontSize: 10 }}>Debt</span>}
                        {b.registered_slot && <span className="liquid-badge savings" style={{ fontSize: 10 }}>{b.registered_slot.replace(':', ' ')}</span>}
                      </div>
                      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 2, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {b.items.length} item{b.items.length !== 1 ? 's' : ''}
                        {b.min_due_day ? ` · earliest due day ${b.min_due_day}` : ''}
                        <ChevronDown size={13} style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
                      </div>
                    </button>

                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      {isLockedFunded ? (
                        <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 800, color: 'var(--income-ink)' }}>
                          {money(b.amount)}
                        </div>
                      ) : (
                        <input
                          type="number"
                          step="0.01"
                          value={displayVal}
                          onChange={(e) => setEditBucketAmt((prev) => ({ ...prev, [b.bucket]: e.target.value }))}
                          aria-label={`Transfer amount for ${b.bucket}`}
                          style={{
                            width: 108,
                            height: 38,
                            padding: '0 8px',
                            borderRadius: 'var(--radius-sm)',
                            border: hasOverride ? '1px solid var(--accent)' : '1px solid var(--border)',
                            background: 'var(--surface-1)',
                            color: 'var(--text-primary)',
                            fontSize: 'var(--fs-md)',
                            fontWeight: 800,
                            textAlign: 'right',
                            fontFamily: 'inherit',
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="liquid-well" style={{ marginTop: 10, padding: '8px 12px', display: 'grid', gap: 6 }}>
                      {b.items.map((it, idx) => (
                        <div key={`${it.name}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, fontSize: 'var(--fs-xs)' }}>
                          <div style={{ minWidth: 0 }}>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{it.name}</span>
                            <span style={{ color: 'var(--text-muted)', marginLeft: 6 }}>
                              {it.due_day ? `Due ${it.due_day}` : it.rule}
                            </span>
                            {it.wipes_out_debt && (
                              <span className="liquid-badge income" style={{ marginLeft: 6, fontSize: 9 }}>Paid off!</span>
                            )}
                          </div>
                          <b style={{ flexShrink: 0 }}>{money(it.amount)}</b>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Primary Confirm / Edit / Undo Footer */}
          <div className="liquid-card" style={{ padding: 16 }}>
            {isLockedFunded ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--income-ink)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={16} /> Transfers confirmed &amp; linked balances updated
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="chip" onClick={() => setEditingRun(true)} style={{ fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Pencil size={13} /> Edit
                  </button>
                  <button className="chip" onClick={handleUndoRun} style={{ fontFamily: 'inherit', color: 'var(--expense-ink)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <RotateCcw size={13} /> Undo
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                <button className="liquid-cta emerald" disabled={busy} onClick={handleConfirmCycle} style={{ width: '100%', padding: '14px 18px', fontSize: 'var(--fs-md)' }}>
                  <CheckCircle2 size={18} /> Confirm &amp; Record {activeCycleView.cycle.short_label} Transfers
                </button>
                {editingRun && (
                  <button className="chip" onClick={() => setEditingRun(false)} style={{ justifySelf: 'center', fontFamily: 'inherit' }}>
                    Cancel Edit
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ──────────────── VIEW 2: 2027 MASTER PLAN ──────────────── */}
      {view === 'plan' && (
        <>
          {/* Phase Switcher & Radar */}
          <div className="liquid-card" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <span className="hdr-label">2027 Allocation Plan</span>
                <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 800, marginTop: 2 }}>
                  {data.phase === 'phase1' ? 'Phase 1 · Debt Attack (Jan–May)' : 'Phase 2 · Wealth Surge (Jun–Dec)'}
                </div>
              </div>
              <div className="liquid-seg">
                <button className={planPhaseView === 'phase1' ? 'active' : ''} onClick={() => setPlanPhaseView('phase1')}>Phase 1</button>
                <button className={planPhaseView === 'phase2' ? 'active' : ''} onClick={() => setPlanPhaseView('phase2')}>Phase 2</button>
              </div>
            </div>

            {planPhaseView !== data.phase && (
              <div className="liquid-well" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
                  Previewing {planPhaseView === 'phase2' ? 'Phase 2 (Wealth Surge)' : 'Phase 1 (Debt Attack)'}.
                </span>
                <button className="liquid-cta emerald" disabled={busy} onClick={() => handleSetPhase(planPhaseView)} style={{ padding: '7px 14px', fontSize: 'var(--fs-xs)' }}>
                  Activate {planPhaseView === 'phase2' ? 'Phase 2' : 'Phase 1'}
                </button>
              </div>
            )}

            {data.radar.length > 0 && (
              <div style={{ display: 'grid', gap: 8 }}>
                {data.radar.map((r) => (
                  <div key={r.id} className="liquid-well" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px' }}>
                    <span className={`liquid-badge ${r.tone === 'good' ? 'income' : r.tone === 'warn' ? 'warning' : 'accent'}`} style={{ marginTop: 2 }}>
                      {r.tone === 'good' ? 'Bonus' : r.tone === 'warn' ? 'Heads up' : 'History'}
                    </span>
                    <div style={{ fontSize: 'var(--fs-xs)' }}>
                      <b style={{ color: 'var(--text-primary)' }}>{r.title}</b>
                      <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>{r.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 12-Month Completion Matrix (Replaces Sheet Jan–Dec "Completed" columns) */}
          <div className="card">
            <span className="hdr-label" style={{ marginBottom: 10 }}>2027 Monthly Completion ({data.year})</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))', gap: 8 }}>
              {data.yearCompletion.map((mc) => {
                const full = mc.funded_count === mc.total_cycles && mc.total_cycles > 0
                const partial = mc.funded_count > 0 && !full
                const selected = mc.month === month
                return (
                  <button
                    key={mc.month}
                    onClick={() => { setMonth(mc.month); setSelectedCycleKey(''); setView('payday') }}
                    className="liquid-well"
                    style={{
                      padding: '9px 6px',
                      textAlign: 'center',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      borderColor: selected ? 'var(--accent)' : full ? 'var(--income)' : 'var(--border)',
                      background: full ? 'var(--income-soft)' : partial ? 'var(--accent-soft)' : undefined,
                    }}
                  >
                    <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 800, color: full ? 'var(--income-ink)' : 'var(--text-primary)' }}>
                      {monthShortLabel(mc.month)} {mc.has_bonus ? '✨' : ''}
                    </div>
                    <div style={{ fontSize: 10, color: full ? 'var(--income-ink)' : 'var(--text-muted)', marginTop: 2 }}>
                      {mc.funded_count}/{mc.total_cycles}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Add Plan Line Button */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
            <span className="hdr-label">Master Plan Lines ({visiblePlanItems.length})</span>
            <button
              className="chip"
              onClick={() => setEditingItem('new')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'inherit' }}
            >
              <Plus size={14} /> Add Line
            </button>
          </div>

          {editingItem && (
            <PlanItemForm
              item={editingItem === 'new' ? undefined : editingItem}
              funds={data.funds}
              debts={data.debts}
              busy={busy}
              onSave={handleSaveItem}
              onDelete={editingItem !== 'new' && editingItem.id ? () => handleDeleteItem(editingItem as AllocationPlanItem) : undefined}
              onCancel={() => setEditingItem(null)}
            />
          )}

          {/* Category Cards with 2026 Historical Benchmark Badges */}
          <div style={{ display: 'grid', gap: 12 }}>
            {[...planByCat.entries()].map(([cat, items]) => {
              const catTotal = round2(items.reduce((s, i) => s + i.monthly_amount, 0))
              const bench2026 = data.benchmarksByCategory[cat]
              return (
                <div key={cat} className="card" style={{ padding: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 800, fontSize: 'var(--fs-md)' }}>{cat}</span>
                      {bench2026 != null && bench2026 > 0 && (
                        <span className="liquid-badge neutral" style={{ fontSize: 10 }}>
                          2026 avg {money(bench2026)}/mo
                        </span>
                      )}
                    </div>
                    <b style={{ fontSize: 'var(--fs-md)' }}>{money(catTotal)}/mo</b>
                  </div>
                  <div style={{ display: 'grid', gap: 0 }}>
                    {items.map((it) => (
                      <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--border)', fontSize: 'var(--fs-sm)' }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>{it.name}</div>
                          <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                            {it.bucket}
                            {it.due_day ? ` · Due day ${it.due_day}` : ''}
                            {it.split_rule === 'flex_remainder' ? ' · Auto flex' : it.split_rule === 'debt_snowball' ? ' · Snowball waterfall' : it.split_rule === 'custom_c1' ? ` · $${it.cycle_1_amount} C1` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                          <b>{money(it.monthly_amount)}</b>
                          <button onClick={() => setEditingItem(it)} aria-label={`Edit ${it.name}`} style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: 'var(--text-muted)' }}>
                            <Pencil size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* ──────────────── VIEW 3: RESERVES & BILLS ──────────────── */}
      {view === 'reserves' && (
        <div style={{ display: 'grid', gap: 18 }}>
          <SinkingFundsCard />
          <BillRunway />
        </div>
      )}
    </div>
  )
}

function PlanItemForm({
  item,
  funds,
  debts,
  busy,
  onSave,
  onDelete,
  onCancel,
}: {
  item?: Partial<AllocationPlanItem>
  funds: { id: string; name: string }[]
  debts: DebtBalance[]
  busy: boolean
  onSave: (p: Partial<AllocationPlanItem>) => void
  onDelete?: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(item?.name ?? '')
  const [category, setCategory] = useState(item?.category ?? 'Housing')
  const [bucket, setBucket] = useState(item?.bucket ?? 'Joint Chequing')
  const [streamKey, setStreamKey] = useState(item?.stream_key ?? 'jean_living')
  const [phase, setPhase] = useState<'all' | 'phase1' | 'phase2'>(item?.phase ?? 'all')
  const [monthly, setMonthly] = useState(item?.monthly_amount != null ? String(item.monthly_amount) : '')
  const [dueDay, setDueDay] = useState(item?.due_day != null ? String(item.due_day) : '')
  const [splitRule, setSplitRule] = useState<string>(item?.split_rule ?? 'auto')
  const [c1Amt, setC1Amt] = useState(item?.cycle_1_amount != null ? String(item.cycle_1_amount) : '')
  const [fundId, setFundId] = useState(item?.linked_fund_id ?? '')
  const [debtName, setDebtName] = useState(item?.linked_debt_name ?? '')
  const [regSlot, setRegSlot] = useState(item?.linked_registered ?? '')

  return (
    <div className="liquid-card" style={{ display: 'grid', gap: 10 }}>
      <div className="hdr-label">{item?.id ? 'Edit plan line' : 'New plan line'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Name</span><input style={inp} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Category</span><input style={inp} value={category} onChange={(e) => setCategory(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Bucket (To)</span><input style={inp} value={bucket} onChange={(e) => setBucket(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Monthly ($)</span><input style={inp} type="number" step="0.01" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Due Day</span><input style={inp} type="number" min="1" max="31" value={dueDay} onChange={(e) => setDueDay(e.target.value)} placeholder="Optional" /></label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Stream</span>
          <select style={inp} value={streamKey} onChange={(e) => setStreamKey(e.target.value)}>
            <option value="jean_living">Jean Living</option>
            <option value="henriette_goals">Henriette Debt/Wealth</option>
            <option value="ccb">CCB</option>
          </select>
        </label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Phase</span>
          <select style={inp} value={phase} onChange={(e) => setPhase(e.target.value as any)}>
            <option value="all">All Phases</option>
            <option value="phase1">Phase 1 (Debt)</option>
            <option value="phase2">Phase 2 (Wealth)</option>
          </select>
        </label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Split Rule</span>
          <select style={inp} value={splitRule} onChange={(e) => setSplitRule(e.target.value)}>
            <option value="auto">Auto (by due day)</option>
            <option value="50_50">50 / 50</option>
            <option value="custom_c1">Weighted Cycle 1</option>
            <option value="cycle_1">Cycle 1 only</option>
            <option value="cycle_2">Cycle 2 only</option>
            <option value="flex_remainder">Flex remainder valve</option>
            <option value="debt_snowball">Debt snowball waterfall</option>
            <option value="monthly">Monthly</option>
          </select>
        </label>
        {splitRule === 'custom_c1' && (
          <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Cycle 1 ($)</span><input style={inp} type="number" step="0.01" value={c1Amt} onChange={(e) => setC1Amt(e.target.value)} /></label>
        )}
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Link Reserve</span>
          <select style={inp} value={fundId} onChange={(e) => setFundId(e.target.value)}>
            <option value="">— none —</option>
            {funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Link Debt</span>
          <select style={inp} value={debtName} onChange={(e) => setDebtName(e.target.value)}>
            <option value="">— none —</option>
            <option value="*snowball*">Smallest-balance snowball</option>
            {debts.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Link Registered</span>
          <select style={inp} value={regSlot} onChange={(e) => setRegSlot(e.target.value)}>
            <option value="">— none —</option>
            <option value="Noah:RESP">Noah RESP</option>
            <option value="Henriette:TFSA">Henriette TFSA</option>
            <option value="Jean:TFSA">Jean TFSA</option>
          </select>
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="liquid-cta emerald" disabled={busy || !name.trim()} onClick={() => onSave({
          id: item?.id,
          name: name.trim(),
          category: category.trim(),
          bucket: bucket.trim(),
          stream_key: streamKey,
          phase,
          monthly_amount: parseFloat(monthly) || 0,
          due_day: dueDay ? Number(dueDay) : null,
          split_rule: splitRule as any,
          cycle_1_amount: splitRule === 'custom_c1' && c1Amt ? Number(c1Amt) : null,
          linked_fund_id: fundId || null,
          linked_debt_name: debtName || null,
          linked_registered: regSlot || null,
          sort: item?.sort ?? 85,
          active: true,
        })} style={{ padding: '8px 16px', fontSize: 'var(--fs-sm)' }}>
          Save Line
        </button>
        <button className="chip" disabled={busy} onClick={onCancel} style={{ fontFamily: 'inherit' }}>Cancel</button>
        {onDelete && (
          <button className="chip" disabled={busy} onClick={onDelete} style={{ color: 'var(--expense-ink)', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Trash2 size={13} /> Delete
          </button>
        )}
      </div>
    </div>
  )
}
