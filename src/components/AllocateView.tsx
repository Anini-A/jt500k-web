'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { hapticSelect, hapticSuccess, hapticTap } from '@/lib/haptics'
import { buildAllocationMoment, emitMoment } from '@/lib/moments'
import { useConfirm, useToast } from './Feedback'
import { useLockScroll } from '@/lib/lockScroll'
import {
  addMonthsYM,
  computeCycleProposal,
  monthLongLabel,
  round2,
  type AllocationPhase,
  type AllocationPlanItem,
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

type StreamTab = 'jean_living' | 'henriette_goals' | 'ccb'

interface AllocResponse {
  today: string
  month: string
  phase: AllocationPhase
  planItems: AllocationPlanItem[]
  funds: { id: string; name: string; target_amount: number; balance: number }[]
  debts: DebtBalance[]
  cycles: { cycle: PaydayCycle; run: PaydayRunRecord | null; proposal: CycleProposal }[]
  upNext: { cycle: PaydayCycle; proposal: CycleProposal } | null
  benchmarksByCategory: Record<string, number>
}

export default function AllocateView() {
  const [month, setMonth] = useState('2027-01')
  const [data, setData] = useState<AllocResponse | null>(
    () => cachedValue<AllocResponse>('/api/allocations?month=2027-01') ?? cachedValue<AllocResponse>('/api/allocations'),
  )
  const [loading, setLoading] = useState(!data)
  const [selectedKey, setSelectedKey] = useState('')
  const [depositInput, setDepositInput] = useState('')
  const [checkedBuckets, setCheckedBuckets] = useState<Set<string>>(new Set())
  const [expandedBucket, setExpandedBucket] = useState<string | null>(null)
  const [bucketOverrides, setBucketOverrides] = useState<Record<string, string>>({})
  const [editingFunded, setEditingFunded] = useState(false)
  const [planSheetOpen, setPlanSheetOpen] = useState(false)
  const [planTab, setPlanTab] = useState<StreamTab>('jean_living')
  const [editingItem, setEditingItem] = useState<Partial<AllocationPlanItem> | 'new' | null>(null)
  const [busy, setBusy] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  useLockScroll(planSheetOpen)

  const load = useCallback(async (target = month) => {
    const d = await getJSON(`/api/allocations?month=${target}`).catch(() => null)
    if (d && !d.error) {
      setData(d)
      setSelectedKey((prev) => {
        if (prev && d.cycles.some((c: any) => c.cycle.cycle_key === prev)) return prev
        return d.cycles.find((c: any) => !c.run)?.cycle.cycle_key ?? d.cycles[0]?.cycle.cycle_key ?? ''
      })
    }
    setLoading(false)
  }, [month])

  useEffect(() => {
    load(month)
  }, [month]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onRefresh = () => load(month)
    window.addEventListener('allocation-updated', onRefresh)
    return () => window.removeEventListener('allocation-updated', onRefresh)
  }, [load, month])

  const activeCycleView = useMemo(() => {
    if (!data?.cycles?.length) return null
    return data.cycles.find((c) => c.cycle.cycle_key === selectedKey) ?? data.cycles[0]
  }, [data, selectedKey])

  useEffect(() => {
    if (!activeCycleView) return
    setDepositInput(String(activeCycleView.run ? activeCycleView.run.actual_income : activeCycleView.cycle.default_amount))
    setBucketOverrides({})
    setExpandedBucket(null)
    setEditingFunded(false)
    if (activeCycleView.run) {
      setCheckedBuckets(new Set(activeCycleView.proposal.buckets.map((b) => b.bucket)))
    } else {
      setCheckedBuckets(new Set())
    }
  }, [activeCycleView?.cycle.month, activeCycleView?.cycle.cycle_key, activeCycleView?.run?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const proposal = useMemo<CycleProposal | null>(() => {
    if (!data || !activeCycleView) return null
    const income = Math.max(0, round2(parseFloat(depositInput) || 0))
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
  }, [data, activeCycleView, depositInput])

  const isFundedLocked = !!activeCycleView?.run && !editingFunded
  const allChecked = !!proposal && proposal.buckets.length > 0 && proposal.buckets.every((b) => checkedBuckets.has(b.bucket))

  const switchMonth = (delta: number) => {
    const next = addMonthsYM(month, delta)
    if (next < '2027-01') return
    hapticSelect()
    setSelectedKey('')
    setMonth(next)
  }

  const toggleCheck = (bucket: string) => {
    if (isFundedLocked) return
    hapticTap()
    setCheckedBuckets((prev) => {
      const next = new Set(prev)
      if (next.has(bucket)) next.delete(bucket)
      else next.add(bucket)
      return next
    })
  }

  const handleConfirm = async () => {
    if (!activeCycleView || !proposal) return
    const income = Math.max(0, round2(parseFloat(depositInput) || 0))
    if (income <= 0) { toast('Enter the deposit amount first.'); return }

    const transfers: TransferLine[] = []
    for (const b of proposal.buckets) {
      const raw = bucketOverrides[b.bucket]
      if (raw !== undefined && raw.trim() !== '' && !isNaN(Number(raw))) {
        const target = Math.max(0, round2(Number(raw)))
        const ratio = b.amount > 0 ? target / b.amount : 1
        let assigned = 0
        b.items.forEach((it, idx) => {
          const isLast = idx === b.items.length - 1
          const amt = isLast ? round2(Math.max(0, target - assigned)) : round2(it.amount * ratio)
          assigned += amt
          if (amt > 0) transfers.push({ ...it, amount: amt })
        })
      } else {
        transfers.push(...b.items)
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
          transfers,
        }),
      })
      if (!res.ok) { toast((await res.json().catch(() => ({}))).error || 'Could not save.'); return }
      hapticSuccess()
      emitMoment(buildAllocationMoment({
        cycle: activeCycleView.cycle,
        transfers,
        phase2Ready: proposal.phase2_ready,
      }))
      setEditingFunded(false)
      await load(month)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      window.dispatchEvent(new CustomEvent('transaction-added'))
    } finally {
      setBusy(false)
    }
  }

  const handleUndo = () => {
    if (!activeCycleView?.run?.id) return
    confirm({
      title: `Undo ${activeCycleView.cycle.short_label}?`,
      message: 'Reverses its debt & reserve updates cleanly.',
      run: async () => {
        setBusy(true)
        try {
          const res = await fetch('/api/allocations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'undo_cycle', id: activeCycleView.run!.id }),
          })
          if (!res.ok) { toast('Could not undo.'); return }
          await load(month)
          window.dispatchEvent(new CustomEvent('allocation-updated'))
          window.dispatchEvent(new CustomEvent('transaction-added'))
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const handleSetPhase = async (phase: AllocationPhase) => {
    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_phase', phase }),
      })
      if (!res.ok) { toast('Could not update phase.'); return }
      hapticSuccess()
      emitMoment({
        kind: 'encourage',
        title: phase === 'phase2' ? 'HF Pay shifted to wealth' : 'HF Pay shifted to debt',
        body: phase === 'phase2'
          ? 'TFSAs, Travel & Emergency HISA are now active on future HF paydays.'
          : '100% of HF Pay is aimed at knocking out remaining debt first.',
      })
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
      hapticSuccess()
      setEditingItem(null)
      await load(month)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteItem = (it: AllocationPlanItem) => {
    confirm({
      title: `Remove “${it.name}”?`,
      message: 'Future allocations will exclude this line.',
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

  const openPlanSheet = () => {
    hapticTap()
    const key = activeCycleView?.cycle.stream_key
    setPlanTab(key === 'henriette_goals' || key === 'ccb' ? key : 'jean_living')
    setEditingItem(null)
    setPlanSheetOpen(true)
  }

  if (loading && !data) {
    return (
      <div className="vision-card" style={{ gap: 10 }}>
        <div className="skel skel-bar" style={{ width: '40%' }} />
        <div className="skel skel-row" />
        <div className="skel skel-row" />
      </div>
    )
  }
  if (!data || !activeCycleView || !proposal) return null

  const subtitle = activeCycleView.cycle.role === 'goals' && data.phase === 'phase2'
    ? 'TFSAs, Travel & Emergency HISA'
    : activeCycleView.cycle.coverage_label

  const ajItems = data.planItems.filter((p) => p.stream_key === 'jean_living')
  const ccbItems = data.planItems.filter((p) => p.stream_key === 'ccb')
  const hfDebtItems = data.planItems.filter((p) => p.stream_key === 'henriette_goals' && (p.phase === 'phase1' || p.phase === 'all'))
  const hfWealthItems = data.planItems.filter((p) => p.stream_key === 'henriette_goals' && p.phase === 'phase2')

  const renderPlanRow = (it: AllocationPlanItem) => {
    const dueLabel = it.stream_key === 'henriette_goals' && it.due_day === 2
      ? ' · Days 2 & 17'
      : it.due_day
        ? ` · Day ${it.due_day}`
        : it.split_rule === 'cycle_1'
          ? ' · 1st-half pay'
          : it.split_rule === 'cycle_2'
            ? ' · 2nd-half pay'
            : ''
    return (
      <div key={it.id} className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{it.name}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            {it.bucket}{dueLabel}{it.split_rule === 'flex_remainder' ? ' · auto remainder' : ''}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <b style={{ fontSize: 'var(--fs-sm)' }}>{money(it.monthly_amount)}</b>
          <button
            onClick={() => setEditingItem(it)}
            aria-label={`Edit ${it.name}`}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4 }}
          >
            <Pencil size={13} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {confirmNode}{toastNode}

      {/* Calm Month Header + Edit Plan */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '0 2px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            className="vision-pill"
            disabled={month <= '2027-01'}
            onClick={() => switchMonth(-1)}
            aria-label="Previous month"
            style={{ padding: 8, opacity: month <= '2027-01' ? 0.35 : 1 }}
          >
            <ChevronLeft size={16} />
          </button>
          <span style={{ fontSize: 'var(--fs-md)', fontWeight: 700, letterSpacing: '-0.015em', padding: '0 4px' }}>
            {monthLongLabel(month)}
          </span>
          <button
            className="vision-pill"
            onClick={() => switchMonth(1)}
            aria-label="Next month"
            style={{ padding: 8 }}
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <button className="vision-pill" onClick={openPlanSheet} style={{ fontSize: 'var(--fs-xs)', padding: '7px 14px' }}>
          Edit Plan
        </button>
      </div>

      {/* Plain Human Income Stream Pills */}
      <div className="chip-scroll" style={{ padding: '2px 0' }}>
        {data.cycles.map((cv) => {
          const active = cv.cycle.cycle_key === activeCycleView.cycle.cycle_key
          const done = !!cv.run
          return (
            <button
              key={cv.cycle.cycle_key}
              onClick={() => { hapticSelect(); setSelectedKey(cv.cycle.cycle_key) }}
              className={`vision-pill ${active ? 'active' : ''}`}
              style={{ flexShrink: 0, fontSize: 'var(--fs-xs)', padding: '9px 15px' }}
            >
              {done && <span style={{ color: '#10b981', fontWeight: 800 }}>✓</span>}
              {cv.cycle.short_label}
            </button>
          )
        })}
      </div>

      {/* Deposit & Transfer Recipe Platter */}
      <div className="vision-card" style={{ gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, letterSpacing: '-0.015em' }}>
              {activeCycleView.cycle.label}
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 2 }}>
              {subtitle}
            </div>
          </div>
          {isFundedLocked && (
            <span className="liquid-badge income">Done ✓</span>
          )}
        </div>

        {/* Deposit Received */}
        <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Deposit received</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text-muted)' }}>$</span>
            <input
              type="number"
              step="0.01"
              disabled={isFundedLocked}
              value={depositInput}
              onChange={(e) => setDepositInput(e.target.value)}
              aria-label="Deposit received"
              style={{
                width: 112,
                background: 'transparent',
                border: 'none',
                borderBottom: isFundedLocked ? 'none' : '1px solid var(--gridline)',
                color: 'var(--text-primary)',
                fontSize: 'var(--fs-title)',
                fontWeight: 700,
                textAlign: 'right',
                fontFamily: 'inherit',
                outline: 'none',
                padding: '2px 0',
              }}
            />
          </div>
        </div>

        {proposal.shortfall > 0 && (
          <div className="vision-row" style={{ background: 'var(--warning-soft)', color: 'var(--warning-ink)', fontSize: 'var(--fs-xs)', fontWeight: 600 }}>
            Short by {money(proposal.shortfall)} — trim a flexible bucket or cover from Emergency HISA.
          </div>
        )}

        {proposal.phase2_ready && data.phase === 'phase1' && (
          <button className="vision-cta" disabled={busy} onClick={() => handleSetPhase('phase2')} style={{ width: '100%' }}>
            Debt cleared — switch HF Pay to TFSAs &amp; Reserves
          </button>
        )}

        {!isFundedLocked && proposal.buckets.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            <span>Transfers</span>
            <span style={{ fontWeight: 600, color: allChecked ? 'var(--accent)' : 'var(--text-muted)' }}>
              {checkedBuckets.size} of {proposal.buckets.length} checked
            </span>
          </div>
        )}

        {/* Transfer Bucket Rows (expand inline — zero page jumps!) */}
        <div style={{ display: 'grid', gap: 8 }}>
          {proposal.buckets.map((b) => {
            const checked = checkedBuckets.has(b.bucket) || isFundedLocked
            const open = expandedBucket === b.bucket
            const valStr = bucketOverrides[b.bucket] !== undefined ? bucketOverrides[b.bucket] : String(b.amount)

            return (
              <div key={b.bucket} className={`vision-row${checked ? ' vision-row--checked' : ''}`} style={{ display: 'grid', gap: open ? 10 : 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                  <button
                    type="button"
                    disabled={isFundedLocked}
                    onClick={() => toggleCheck(b.bucket)}
                    className={`vision-chk ${checked ? 'on' : ''}`}
                    aria-label={`Mark ${b.bucket} transferred`}
                  >
                    {checked && <Check size={13} strokeWidth={3.2} />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setExpandedBucket(open ? null : b.bucket)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      textAlign: 'left',
                      font: 'inherit',
                      color: 'inherit',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <span style={{ fontSize: 'var(--fs-base)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.bucket}
                    </span>
                    {b.is_flex && (
                      <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 400 }}>· auto</span>
                    )}
                    <ChevronDown
                      size={13}
                      style={{
                        color: 'var(--text-muted)',
                        flexShrink: 0,
                        transform: open ? 'rotate(180deg)' : 'none',
                        transition: 'transform 0.2s ease',
                      }}
                    />
                  </button>

                  {isFundedLocked ? (
                    <span style={{ fontSize: 'var(--fs-base)', fontWeight: 700, flexShrink: 0 }}>
                      {money(b.amount)}
                    </span>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={valStr}
                      onChange={(e) => setBucketOverrides((prev) => ({ ...prev, [b.bucket]: e.target.value }))}
                      aria-label={`Amount for ${b.bucket}`}
                      style={{
                        width: 96,
                        background: 'transparent',
                        border: 'none',
                        borderBottom: '1px solid transparent',
                        color: 'var(--text-primary)',
                        fontSize: 'var(--fs-base)',
                        fontWeight: 700,
                        textAlign: 'right',
                        fontFamily: 'inherit',
                        outline: 'none',
                        padding: '2px 0',
                      }}
                    />
                  )}
                </div>

                {open && (
                  <div style={{ paddingLeft: 35, paddingTop: 8, borderTop: '1px solid var(--border)', display: 'grid', gap: 5 }}>
                    {b.items.map((it, idx) => (
                      <div key={`${it.name}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                        <span>
                          {it.name}
                          {it.due_day ? ` · Day ${it.due_day}` : ''}
                          {it.wipes_out_debt ? ' · paid off ✓' : ''}
                        </span>
                        <span style={{ fontWeight: 600, color: 'var(--text-secondary)', flexShrink: 0 }}>{money(it.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Primary Monochrome Action */}
        {isFundedLocked ? (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', paddingTop: 2 }}>
            <button className="vision-pill" onClick={() => setEditingFunded(true)} style={{ fontSize: 'var(--fs-xs)' }}>
              Edit
            </button>
            <button className="vision-pill" onClick={handleUndo} style={{ fontSize: 'var(--fs-xs)', color: 'var(--expense-ink)' }}>
              Undo Allocation
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            <button className="vision-cta" disabled={busy} onClick={handleConfirm} style={{ width: '100%' }}>
              {busy ? 'Saving…' : allChecked ? 'Mark Allocated ✓' : 'Mark All Allocated ✓'}
            </button>
            {editingFunded && (
              <button className="vision-pill" onClick={() => setEditingFunded(false)} style={{ justifySelf: 'center', fontSize: 'var(--fs-xs)' }}>
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {/* In-Place 2027 Plan Sheet (strict per-stream tabs) */}
      {planSheetOpen && createPortal(
        <div className="modal-backdrop" onClick={() => { setPlanSheetOpen(false); setEditingItem(null) }}>
          <div className="modal-card glass modal-tall" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>2027 Plan</h2>
              <button className="modal-x" onClick={() => { setPlanSheetOpen(false); setEditingItem(null) }}>Done</button>
            </div>

            <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              <div className="liquid-seg">
                <button className={planTab === 'jean_living' ? 'active' : ''} onClick={() => { hapticSelect(); setPlanTab('jean_living'); setEditingItem(null) }}>
                  AJ Pay
                </button>
                <button className={planTab === 'henriette_goals' ? 'active' : ''} onClick={() => { hapticSelect(); setPlanTab('henriette_goals'); setEditingItem(null) }}>
                  HF Pay
                </button>
                <button className={planTab === 'ccb' ? 'active' : ''} onClick={() => { hapticSelect(); setPlanTab('ccb'); setEditingItem(null) }}>
                  CCB
                </button>
              </div>
              <button className="vision-pill" onClick={() => setEditingItem('new')} style={{ fontSize: 'var(--fs-xs)' }}>
                <Plus size={13} /> Add line
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', display: 'grid', gap: 10, paddingBottom: 8, alignContent: 'start' }}>
              {editingItem && (
                <InlinePlanForm
                  item={editingItem === 'new' ? undefined : editingItem}
                  defaultStream={planTab}
                  defaultPhase={planTab === 'henriette_goals' ? data.phase : 'all'}
                  funds={data.funds}
                  debts={data.debts}
                  busy={busy}
                  onSave={handleSaveItem}
                  onDelete={editingItem !== 'new' && editingItem.id ? () => handleDeleteItem(editingItem as AllocationPlanItem) : undefined}
                  onCancel={() => setEditingItem(null)}
                />
              )}

              {planTab === 'jean_living' && (
                <>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', padding: '0 4px', lineHeight: 1.45 }}>
                    Covers household bills, groceries, car &amp; family living (~$2,800 × 2/mo). Emergency Buffer auto-adjusts to actual pay.
                  </div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {ajItems.map(renderPlanRow)}
                  </div>
                </>
              )}

              {planTab === 'ccb' && (
                <>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', padding: '0 4px', lineHeight: 1.45 }}>
                    Monthly Canada Child Benefit on the 20th — goes straight to Noah’s RESP.
                  </div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {ccbItems.map(renderPlanRow)}
                  </div>
                </>
              )}

              {planTab === 'henriette_goals' && (
                <div style={{ display: 'grid', gap: 14 }}>
                  {/* Section 1: Active Debt Payoff */}
                  <div className="vision-card" style={{ padding: 14, gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>Now · Paying Off Debt</span>
                      {data.phase === 'phase1' ? (
                        <span className="liquid-badge income">Active</span>
                      ) : (
                        <button className="vision-pill" disabled={busy} onClick={() => handleSetPhase('phase1')} style={{ fontSize: 'var(--fs-xs)', padding: '5px 12px' }}>
                          Use Debt Plan
                        </button>
                      )}
                    </div>
                    <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      100% of HF Pay knocks out smallest balances first until all non-mortgage debt hits $0.
                    </div>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {hfDebtItems.map(renderPlanRow)}
                    </div>
                  </div>

                  {/* Section 2: After Debt Is $0 */}
                  <div className="vision-card" style={{ padding: 14, gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>After Debt Is $0 · TFSAs &amp; Savings</span>
                      {data.phase === 'phase2' ? (
                        <span className="liquid-badge income">Active</span>
                      ) : (
                        <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 600 }}>Est. May 2027</span>
                      )}
                    </div>
                    <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      Once debt is $0, HF Pay shifts automatically into TFSAs, Travel &amp; Emergency HISA.
                    </div>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {hfWealthItems.map(renderPlanRow)}
                    </div>
                    {data.phase === 'phase1' && (
                      <button className="vision-pill" disabled={busy} onClick={() => handleSetPhase('phase2')} style={{ justifySelf: 'start', fontSize: 'var(--fs-xs)', marginTop: 2 }}>
                        Switch to After-Debt Plan
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

function InlinePlanForm({
  item,
  defaultStream,
  defaultPhase,
  funds,
  debts,
  busy,
  onSave,
  onDelete,
  onCancel,
}: {
  item?: Partial<AllocationPlanItem>
  defaultStream: StreamTab
  defaultPhase: 'all' | 'phase1' | 'phase2'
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
  const [monthly, setMonthly] = useState(item?.monthly_amount != null ? String(item.monthly_amount) : '')
  const [dueDay, setDueDay] = useState(item?.due_day != null ? String(item.due_day) : '')
  const [streamKey, setStreamKey] = useState(item?.stream_key ?? defaultStream)
  const [phase, setPhase] = useState<'all' | 'phase1' | 'phase2'>(item?.phase ?? defaultPhase)
  const [splitRule, setSplitRule] = useState<string>(item?.split_rule ?? 'auto')
  const [fundId, setFundId] = useState(item?.linked_fund_id ?? '')
  const [debtName, setDebtName] = useState(item?.linked_debt_name ?? '')

  return (
    <div className="vision-card" style={{ padding: 14, gap: 10 }}>
      <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--text-muted)' }}>
        {item?.id ? 'Edit plan line' : 'New plan line'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <input className="vision-input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="vision-input" placeholder="Bucket" value={bucket} onChange={(e) => setBucket(e.target.value)} />
        <input className="vision-input" type="number" step="0.01" placeholder="Monthly $" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        <input className="vision-input" type="number" min="1" max="31" placeholder="Due day" value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
        <select className="vision-input" value={streamKey} onChange={(e) => setStreamKey(e.target.value)}>
          <option value="jean_living">AJ Pay</option>
          <option value="henriette_goals">HF Pay</option>
          <option value="ccb">CCB</option>
        </select>
        {streamKey === 'henriette_goals' ? (
          <select className="vision-input" value={phase} onChange={(e) => setPhase(e.target.value as 'all' | 'phase1' | 'phase2')}>
            <option value="phase1">While paying off debt</option>
            <option value="phase2">After debt is $0</option>
            <option value="all">Always</option>
          </select>
        ) : (
          <select className="vision-input" value={splitRule} onChange={(e) => setSplitRule(e.target.value)}>
            <option value="auto">Auto by due day</option>
            <option value="cycle_1">1st of month (Cycle 1)</option>
            <option value="cycle_2">15th of month (Cycle 2)</option>
            <option value="50_50">50 / 50</option>
            <option value="custom_c1">Weighted</option>
            <option value="flex_remainder">Auto remainder</option>
            <option value="debt_snowball">Debt snowball</option>
            <option value="monthly">Monthly</option>
          </select>
        )}
        <select className="vision-input" value={fundId} onChange={(e) => setFundId(e.target.value)}>
          <option value="">No reserve link</option>
          {funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <select className="vision-input" value={debtName} onChange={(e) => setDebtName(e.target.value)}>
          <option value="">No debt link</option>
          <option value="*snowball*">Smallest-balance snowball</option>
          {debts.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
        </select>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          className="vision-cta"
          disabled={busy || !name.trim()}
          onClick={() => onSave({
            id: item?.id,
            name: name.trim(),
            category: category.trim(),
            bucket: bucket.trim(),
            monthly_amount: parseFloat(monthly) || 0,
            due_day: dueDay ? Number(dueDay) : null,
            stream_key: streamKey,
            phase: streamKey === 'henriette_goals' ? phase : 'all',
            split_rule: splitRule as any,
            linked_fund_id: fundId || null,
            linked_debt_name: debtName || null,
            cycle_1_amount: item?.cycle_1_amount ?? null,
            linked_registered: item?.linked_registered ?? null,
            sort: item?.sort ?? 85,
            active: true,
          })}
          style={{ padding: '9px 18px', fontSize: 'var(--fs-xs)' }}
        >
          Save
        </button>
        <button className="vision-pill" disabled={busy} onClick={onCancel} style={{ fontSize: 'var(--fs-xs)' }}>Cancel</button>
        {onDelete && (
          <button className="vision-pill" disabled={busy} onClick={onDelete} style={{ fontSize: 'var(--fs-xs)', color: 'var(--expense-ink)' }}>
            <Trash2 size={13} /> Delete
          </button>
        )}
      </div>
    </div>
  )
}
