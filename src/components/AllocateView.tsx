'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { hapticSelect, hapticSuccess, hapticTap } from '@/lib/haptics'
import { buildAllocationMoment, emitMoment } from '@/lib/moments'
import { useConfirm, useToast } from './Feedback'
import { useLockScroll } from '@/lib/lockScroll'
import { usePrivacy } from '@/lib/privacy'
import { resetAllocateDockState, setAllocateDockState } from '@/lib/allocateDock'
import HeaderNav from './HeaderNav'
import NotificationBell from './NotificationCenter'
import {
  ALL_PLAN_BUCKETS,
  DEFAULT_LEFTOVER_MODE,
  SPENDING_HUBS,
  addMonthsYM,
  applyBucketAdjustments,
  computeMonthProposals,
  daysInMonthYM,
  monthLongLabel,
  normKey,
  round2,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type BucketLeftoverInput,
  type CycleProposal,
  type DebtBalance,
  type LeftoverMode,
  type PaydayCycle,
  type PaydayRunRecord,
} from '@/lib/allocations'

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

// Transfer rows always show cents ($762.20, $300.00) so the column lines up.
const money2 = (n: number) =>
  n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

const formatDigits = (n: number, decimals: 2 | 'auto' = 2) =>
  n.toLocaleString('en-CA', {
    minimumFractionDigits: decimals === 2 ? 2 : Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

function sanitizeDecimal(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '')
  const dot = cleaned.indexOf('.')
  if (dot === -1) return cleaned
  const intPart = cleaned.slice(0, dot)
  const fracPart = cleaned.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  return `${intPart}.${fracPart}`
}

function FixedMoney({
  amount,
  decimals = 2,
  hidden,
  style,
}: {
  amount: number
  decimals?: 2 | 'auto'
  hidden?: boolean
  style?: CSSProperties
}) {
  if (hidden) return <span style={style}>•••••</span>
  return (
    <span className="amt-pair" style={style}>
      <span className="amt-sign">$</span>
      <span>{formatDigits(amount, decimals)}</span>
    </span>
  )
}

function EditableMoney({
  value,
  onChange,
  onEmptyReset,
  decimals = 2,
  placeholder = '0',
  variant = 'subtle',
  ariaLabel,
  style,
}: {
  value: string
  onChange: (next: string) => void
  onEmptyReset?: () => void
  decimals?: 2 | 'auto'
  placeholder?: string
  variant?: 'underline' | 'subtle' | 'pill'
  ariaLabel: string
  style?: CSSProperties
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    if (!focused) setDraft(value)
  }, [value, focused])

  const formattedIdle = (() => {
    if (value.trim() === '') return ''
    const n = Number(value)
    return Number.isFinite(n) ? formatDigits(n, decimals) : value
  })()

  const shown = focused ? draft : formattedIdle
  const cls =
    variant === 'pill'
      ? 'amt-pair is-pill privacy-amt'
      : variant === 'underline'
        ? 'amt-pair is-editable privacy-amt'
        : 'amt-pair is-editable is-subtle privacy-amt'

  return (
    <span
      className={cls}
      style={style}
      onClick={() => inputRef.current?.focus()}
    >
      <span className="amt-sign">$</span>
      <span className="amt-sizer" data-value={shown || placeholder}>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          value={shown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          onFocus={() => {
            setDraft(value)
            setFocused(true)
          }}
          onChange={(e) => {
            const next = sanitizeDecimal(e.target.value)
            setDraft(next)
            onChange(next)
          }}
          onBlur={() => {
            setFocused(false)
            if (draft.trim() === '' && onEmptyReset) {
              onEmptyReset()
            }
          }}
        />
      </span>
    </span>
  )
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function longMonthYearLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${LONG_MONTHS[(m || 1) - 1] ?? 'January'} ${y}`
}

function periodHeaderOf(cycle: PaydayCycle): { title: string; note?: string } {
  if (cycle.is_bonus_paycheque) {
    return { title: '3rd Paycheque Bonus', note: '100% accelerates goal' }
  }
  if (cycle.role === 'ccb') {
    const [, m] = cycle.month.split('-').map(Number)
    const mLabel = SHORT_MONTHS[(m || 1) - 1] ?? 'Jan'
    const dim = daysInMonthYM(cycle.month)
    return { title: `Covers ${mLabel} 1–${dim} · Noah’s RESP` }
  }
  const match = cycle.coverage_label?.match(/^Covers\s+(.+?)\s+bills/i)
  if (match?.[1]) {
    const cleanSpan = match[1].replace(/\./g, '').trim()
    return { title: `Covers ${cleanSpan}` }
  }
  return { title: cycle.coverage_label || cycle.short_label }
}

function MonthSwitcherPill({
  month,
  dir,
  onStep,
}: {
  month: string
  dir: 1 | -1 | 0
  onStep: (delta: number) => void
}) {
  const canPrev = month > '2027-01'
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const [dragX, setDragX] = useState(0)

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    if (!t) return
    startRef.current = { x: t.clientX, y: t.clientY }
    setDragX(0)
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    const s = startRef.current
    const t = e.touches[0]
    if (!s || !t) return
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    if (Math.abs(dx) < Math.abs(dy)) return
    const damp = dx > 0 && !canPrev ? 0.18 : 0.45
    setDragX(Math.max(-28, Math.min(28, dx * damp)))
  }

  const handleTouchEnd = (e: React.TouchEvent) => {
    const s = startRef.current
    const t = e.changedTouches[0]
    startRef.current = null
    setDragX(0)
    if (!s || !t) return
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    if (Math.abs(dx) < 26 || Math.abs(dx) < Math.abs(dy)) return
    if (dx < 0) onStep(1)
    else if (canPrev) onStep(-1)
  }

  return (
    <div
      className="month-pill"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => { startRef.current = null; setDragX(0) }}
      aria-label={`Month ${longMonthYearLabel(month)} — swipe left or right to change`}
    >
      <button
        type="button"
        className="month-pill-arrow"
        disabled={!canPrev}
        onClick={() => onStep(-1)}
        aria-label="Previous month"
      >
        <ChevronLeft size={15} strokeWidth={2.3} />
      </button>
      <div className="month-pill-viewport">
        <span
          key={month}
          className={`month-pill-label${dir > 0 ? ' from-right' : dir < 0 ? ' from-left' : ''}`}
          style={dragX ? { transform: `translateX(${dragX}px)`, transition: 'none' } : undefined}
        >
          {longMonthYearLabel(month)}
        </span>
      </div>
      <button
        type="button"
        className="month-pill-arrow"
        onClick={() => onStep(1)}
        aria-label="Next month"
      >
        <ChevronRight size={15} strokeWidth={2.3} />
      </button>
    </div>
  )
}

const LEFTOVER_RULES_KEY = 'jt500k_leftover_rules_v1'
const HUB_SET = new Set<string>(SPENDING_HUBS)
type PlanTab = 'accounts' | 'goals'

interface AllocResponse {
  today: string
  month: string
  phase: AllocationPhase
  streams: AllocationStream[]
  planItems: AllocationPlanItem[]
  funds: { id: string; name: string; target_amount: number; balance: number }[]
  debts: DebtBalance[]
  cycles: { cycle: PaydayCycle; run: PaydayRunRecord | null; proposal: CycleProposal }[]
  upNext: { cycle: PaydayCycle; proposal: CycleProposal } | null
  benchmarksByCategory: Record<string, number>
}

// useLayoutEffect warns during SSR; this variant is a no-op there and runs before paint in the browser.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export default function AllocateView() {
  const { m, hidden } = usePrivacy()
  // The first render must match the server's (no cached data), or React throws a hydration
  // error. The cached snapshot is applied right after hydration, before the first paint.
  const [month, setMonth] = useState<string>('2027-01')
  const [monthDir, setMonthDir] = useState<1 | -1 | 0>(0)
  const [explicitMonth, setExplicitMonth] = useState<string | null>(null)
  const [data, setData] = useState<AllocResponse | null>(null)
  const [loading, setLoading] = useState(true)
  useIsoLayoutEffect(() => {
    const cached = cachedValue<AllocResponse>('/api/allocations')
    if (!cached) return
    setData(cached)
    setMonth(cached.month ?? '2027-01')
    setLoading(false)
  }, [])
  const [selectedKey, setSelectedKey] = useState('')
  const [depositInput, setDepositInput] = useState('')
  const [checkedBuckets, setCheckedBuckets] = useState<Set<string>>(new Set())
  const [expandedBucket, setExpandedBucket] = useState<string | null>(null)
  const [bucketOverrides, setBucketOverrides] = useState<Record<string, string>>({})
  const [leftoverInputs, setLeftoverInputs] = useState<Record<string, string>>({})
  const [leftoverModes, setLeftoverModes] = useState<Record<string, LeftoverMode>>(DEFAULT_LEFTOVER_MODE)
  const [editingFunded, setEditingFunded] = useState(false)
  const [confirmAllocOpen, setConfirmAllocOpen] = useState(false)
  const [planSheetOpen, setPlanSheetOpen] = useState(false)
  const [planTab, setPlanTab] = useState<PlanTab>('accounts')
  const [editingItem, setEditingItem] = useState<Partial<AllocationPlanItem> | 'new' | null>(null)
  const [busy, setBusy] = useState(false)
  const { confirm, confirmNode } = useConfirm()
  const { toast, toastNode } = useToast()
  useLockScroll(planSheetOpen || confirmAllocOpen)

  // Remember preferred Top up less vs Roll over default per real account
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LEFTOVER_RULES_KEY)
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed && typeof parsed === 'object') {
          setLeftoverModes({ ...DEFAULT_LEFTOVER_MODE, ...parsed })
        }
      }
    } catch { /* ignore storage errors */ }
  }, [])

  const setAccountLeftoverMode = (bucket: string, mode: LeftoverMode) => {
    hapticSelect()
    setLeftoverModes((prev) => {
      const next = { ...prev, [bucket]: mode }
      try { localStorage.setItem(LEFTOVER_RULES_KEY, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }

  const load = useCallback(async (target?: string) => {
    const url = target ? `/api/allocations?month=${target}` : '/api/allocations'
    const d = await getJSON(url).catch(() => null)
    if (d && !d.error) {
      setData(d)
      if (!target && d.month) setMonth(d.month)
      setSelectedKey((prev) => {
        if (prev && d.cycles.some((c: any) => c.cycle.cycle_key === prev)) return prev
        return d.cycles.find((c: any) => !c.run)?.cycle.cycle_key ?? d.cycles[0]?.cycle.cycle_key ?? ''
      })
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load(explicitMonth ?? undefined)
  }, [explicitMonth, load])

  useEffect(() => {
    const onRefresh = () => load(month)
    window.addEventListener('allocation-updated', onRefresh)
    window.addEventListener('app-refresh', onRefresh)
    return () => {
      window.removeEventListener('allocation-updated', onRefresh)
      window.removeEventListener('app-refresh', onRefresh)
    }
  }, [load, month])

  const activeCycleView = useMemo(() => {
    if (!data?.cycles?.length) return null
    return data.cycles.find((c) => c.cycle.cycle_key === selectedKey) ?? data.cycles[0]
  }, [data, selectedKey])

  useEffect(() => {
    if (!activeCycleView) return
    const run = activeCycleView.run
    setDepositInput(String(run ? run.actual_income : activeCycleView.cycle.default_amount))
    setLeftoverInputs({})
    setExpandedBucket(null)
    setEditingFunded(false)
    setConfirmAllocOpen(false)

    if (run?.status === 'funded') {
      setBucketOverrides({})
      setCheckedBuckets(new Set(activeCycleView.proposal.buckets.map((b) => b.bucket)))
    } else if (run?.status === 'draft') {
      // Restore checked state & custom non-sweep bucket overrides from saved partial draft
      const savedBuckets = activeCycleView.proposal.buckets
      setCheckedBuckets(new Set(savedBuckets.filter((b) => b.all_completed).map((b) => b.bucket)))
      const overrides: Record<string, string> = {}
      for (const b of savedBuckets) {
        if (!b.is_sweep && b.amount > 0) overrides[b.bucket] = String(b.amount)
      }
      setBucketOverrides(overrides)
    } else {
      setBucketOverrides({})
      setCheckedBuckets(new Set())
    }
  }, [activeCycleView?.cycle.month, activeCycleView?.cycle.cycle_key, activeCycleView?.run?.id, activeCycleView?.run?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  // Starting debts right BEFORE the active cycle runs (for accurate live snowball rebalancing)
  const { baseProposal, debtsBeforeActive } = useMemo<{ baseProposal: CycleProposal | null; debtsBeforeActive: DebtBalance[] }>(() => {
    if (!data || !activeCycleView) return { baseProposal: null, debtsBeforeActive: [] }
    const activeKey = activeCycleView.cycle.cycle_key
    const run = activeCycleView.run
    const isReEditing = !!run && (editingFunded || run.status === 'draft')
    const income = Math.max(0, round2(parseFloat(depositInput) || 0))

    // Restore completed debt payments from the active run (when editing funded or continuing a partial draft)
    const startDebts: DebtBalance[] = data.debts.map((d) => ({ ...d }))
    if (isReEditing && run) {
      for (const t of run.transfers) {
        if (t.completed === false || !t.debt_name) continue
        const found = startDebts.find((d) => normKey(d.name) === normKey(t.debt_name))
        if (found) found.remaining = round2(found.remaining + (Number(t.amount) || 0))
        else startDebts.push({ name: t.debt_name, remaining: round2(Number(t.amount) || 0) })
      }
    }

    const fundedRunsByCycleKey: Record<string, PaydayRunRecord | null> = {}
    const incomesByCycleKey: Record<string, number> = {}
    for (const cv of data.cycles) {
      const k = cv.cycle.cycle_key
      fundedRunsByCycleKey[k] = k === activeKey && isReEditing ? null : cv.run
      if (k === activeKey) incomesByCycleKey[k] = income
      else incomesByCycleKey[k] = cv.run ? cv.run.actual_income : cv.cycle.default_amount
    }

    const map = computeMonthProposals({
      month: data.month,
      cycles: data.cycles.map((c) => c.cycle),
      incomesByCycleKey,
      fundedRunsByCycleKey,
      planItems: data.planItems,
      phase: data.phase,
      debts: startDebts,
    })

    // Advance working debts past earlier unfunded cycles so applyBucketAdjustments sees exact balances at activeKey
    const preDebts = startDebts.map((d) => ({ ...d }))
    for (const cv of data.cycles) {
      if (cv.cycle.cycle_key === activeKey) break
      if (cv.cycle.role === 'ccb') continue
      if (fundedRunsByCycleKey[cv.cycle.cycle_key]) {
        const earlierRun = fundedRunsByCycleKey[cv.cycle.cycle_key]!
        if (earlierRun.status === 'draft') {
          for (const t of earlierRun.transfers) {
            if (t.completed === false && t.debt_name) {
              const d = preDebts.find((x) => normKey(x.name) === normKey(t.debt_name))
              if (d) d.remaining = round2(Math.max(0, d.remaining - t.amount))
            }
          }
        }
        continue
      }
      const earlier = map[cv.cycle.cycle_key]
      if (!earlier) continue
      for (const t of earlier.transfers) {
        if (!t.debt_name) continue
        const d = preDebts.find((x) => normKey(x.name) === normKey(t.debt_name))
        if (d) d.remaining = round2(Math.max(0, d.remaining - t.amount))
      }
    }

    return { baseProposal: map[activeKey] ?? null, debtsBeforeActive: preDebts }
  }, [data, activeCycleView, depositInput, editingFunded])

  const isFundedLocked = activeCycleView?.run?.status === 'funded' && !editingFunded
  const isDraftRun = activeCycleView?.run?.status === 'draft'

  // Apply Leftover (Top up less / Roll over) + manual amount overrides live into Goal Sweep
  const proposal = useMemo<CycleProposal | null>(() => {
    if (!baseProposal || !data) return null
    if (isFundedLocked) return baseProposal

    const leftovers: Record<string, BucketLeftoverInput> = {}
    for (const [bucket, raw] of Object.entries(leftoverInputs)) {
      const val = round2(Math.max(0, parseFloat(raw) || 0))
      if (val > 0) {
        leftovers[bucket] = {
          amount: val,
          mode: leftoverModes[bucket] ?? DEFAULT_LEFTOVER_MODE[bucket] ?? 'roll_over',
        }
      }
    }
    const manualOverrides: Record<string, number> = {}
    for (const [bucket, raw] of Object.entries(bucketOverrides)) {
      if (raw.trim() !== '' && Number.isFinite(Number(raw))) {
        manualOverrides[bucket] = round2(Math.max(0, Number(raw)))
      }
    }

    if (Object.keys(leftovers).length === 0 && Object.keys(manualOverrides).length === 0) {
      return applyBucketAdjustments({
        proposal: baseProposal,
        leftovers: {},
        manualOverrides: {},
        planItems: data.planItems,
        phase: data.phase,
        debts: debtsBeforeActive,
      })
    }

    return applyBucketAdjustments({
      proposal: baseProposal,
      leftovers,
      manualOverrides,
      planItems: data.planItems,
      phase: data.phase,
      debts: debtsBeforeActive,
    })
  }, [baseProposal, data, isFundedLocked, leftoverInputs, leftoverModes, bucketOverrides, debtsBeforeActive])

  const allChecked = !!proposal && proposal.buckets.length > 0 && proposal.buckets.every((b) => checkedBuckets.has(b.bucket))
  const checkedSum = proposal
    ? round2(proposal.buckets.filter((b) => checkedBuckets.has(b.bucket)).reduce((s, b) => s + b.amount, 0))
    : 0

  const dockActionsRef = useRef<{
    requestAllocateConfirm: () => void
    setEditingFunded: (v: boolean) => void
  }>({ requestAllocateConfirm: () => {}, setEditingFunded: () => {} })

  const hasReadyProposal = Boolean(data && activeCycleView && proposal)
  const totalBucketsCount = proposal?.buckets.length ?? 0
  const checkedBucketsCount = checkedBuckets.size

  useEffect(() => {
    setAllocateDockState({
      ready: hasReadyProposal,
      busy,
      isFundedLocked,
      editingFunded,
      checkedCount: checkedBucketsCount,
      totalCount: totalBucketsCount,
      allChecked,
      onAllocate: () => dockActionsRef.current.requestAllocateConfirm(),
      onCancelEdit: () => dockActionsRef.current.setEditingFunded(false),
    })
  }, [hasReadyProposal, busy, isFundedLocked, editingFunded, checkedBucketsCount, totalBucketsCount, allChecked])

  useEffect(() => () => resetAllocateDockState(), [])

  const switchMonth = (delta: number) => {
    const next = addMonthsYM(month, delta)
    if (next < '2027-01') return
    hapticSelect()
    setMonthDir(delta > 0 ? 1 : -1)
    setSelectedKey('')
    setMonth(next)
    setExplicitMonth(next)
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

  const saveAllocation = async (mode: 'all' | 'partial_draft' | 'close_partial') => {
    if (!activeCycleView || !proposal) return
    const income = Math.max(0, round2(parseFloat(depositInput) || 0))
    if (income <= 0) { toast('Enter the deposit amount first.'); return }

    const status: 'draft' | 'funded' = mode === 'partial_draft' ? 'draft' : 'funded'
    const transfers = mode === 'all'
      ? proposal.transfers.map((t) => ({ ...t, completed: true }))
      : mode === 'partial_draft'
        ? proposal.transfers.map((t) => ({ ...t, completed: checkedBuckets.has(t.bucket.trim()) }))
        : proposal.transfers
            .filter((t) => checkedBuckets.has(t.bucket.trim()))
            .map((t) => ({ ...t, completed: true }))

    const completedTransfers = transfers.filter((t) => t.completed !== false)

    setBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_cycle',
          status,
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
      if (mode === 'partial_draft') {
        const wiped = completedTransfers.filter((t) => t.wipes_out_debt && t.debt_name)
        if (wiped.length > 0) {
          emitMoment(buildAllocationMoment({
            cycle: activeCycleView.cycle,
            transfers: completedTransfers,
            phase2Ready: false,
          }))
        } else {
          emitMoment({
            kind: 'encourage',
            title: 'Progress saved',
            body: `${checkedBuckets.size} of ${proposal.buckets.length} transfers recorded (${money(checkedSum)}) — remaining items stay open for later.`,
          })
        }
      } else {
        emitMoment(buildAllocationMoment({
          cycle: activeCycleView.cycle,
          transfers: completedTransfers,
          phase2Ready: mode === 'all' && proposal.phase2_ready,
        }))
      }
      setEditingFunded(false)
      await load(month)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      window.dispatchEvent(new CustomEvent('transaction-added'))
    } finally {
      setBusy(false)
    }
  }

  const requestAllocateConfirm = () => {
    if (!activeCycleView || !proposal || busy || isFundedLocked) return
    const income = Math.max(0, round2(parseFloat(depositInput) || 0))
    if (income <= 0) { toast('Enter the deposit amount first.'); return }
    hapticTap()
    setConfirmAllocOpen(true)
  }

  dockActionsRef.current = { requestAllocateConfirm, setEditingFunded }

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
        title: phase === 'phase2' ? 'Switched to Wealth Surge' : 'Switched to Debt Attack',
        body: phase === 'phase2'
          ? 'TFSAs, Travel & Emergency HISA now sweep every payday.'
          : 'Remaining cash on every payday sweeps straight to debt.',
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
    if (!data) return
    hapticTap()
    setPlanTab(activeCycleView?.cycle.role === 'ccb' ? 'goals' : 'accounts')
    setEditingItem(null)
    setPlanSheetOpen(true)
  }

  const headerBar = (
    <header className="top top--allocate" style={{ marginBottom: 14 }}>
      <NotificationBell />
      <MonthSwitcherPill month={month} dir={monthDir} onStep={switchMonth} />
      <HeaderNav current="allocate" />
    </header>
  )

  if (loading && !data) {
    return (
      <>
        {headerBar}
        <div className="vision-card" style={{ gap: 10 }}>
          <div className="skel skel-bar" style={{ width: '40%' }} />
          <div className="skel skel-row" />
          <div className="skel skel-row" />
        </div>
      </>
    )
  }
  if (!data || !activeCycleView || !proposal) return headerBar

  const periodHeader = periodHeaderOf(activeCycleView.cycle)

  const accountGroups = [
    { name: 'Bills Hub', caption: 'All housing, utility, gym & Noah PADs (+ RBC Loan PADs while active)' },
    { name: 'Food Account', caption: 'Groceries & eating out' },
    { name: 'Car Account', caption: 'MPI Day 22, gas & car upkeep' },
    { name: 'HF Personal', caption: 'Henriette fun money, personal care & RBC fee' },
    { name: 'AJ Personal', caption: 'Jean fun money & RBC fee' },
    { name: 'Paycheque Hub', caption: 'Stays in joint landing account — Emergency & Home reserves, Subs & direct charges' },
    { name: 'HISA', caption: 'Dedicated HISA savings' },
  ].map((g) => {
    const items = data.planItems.filter((p) => p.stream_key !== 'ccb' && p.phase === 'all' && p.bucket === g.name)
    const total = round2(items.reduce((s, x) => s + Number(x.monthly_amount), 0))
    return { ...g, items, total }
  }).filter((g) => g.items.length > 0)

  const debtPlanItems = data.planItems.filter((p) => p.stream_key !== 'ccb' && p.phase === 'phase1')
  const wealthPlanItems = data.planItems.filter((p) => p.stream_key !== 'ccb' && p.phase === 'phase2')
  const ccbItems = data.planItems.filter((p) => p.stream_key === 'ccb')

  const renderPlanRow = (it: AllocationPlanItem) => {
    if (editingItem && editingItem !== 'new' && editingItem.id === it.id) {
      return (
        <InlinePlanForm
          key={it.id}
          item={it}
          defaultPhase={it.phase}
          funds={data.funds}
          debts={data.debts}
          busy={busy}
          onSave={handleSaveItem}
          onDelete={() => handleDeleteItem(it)}
          onCancel={() => setEditingItem(null)}
        />
      )
    }
    const baseDueLabel = it.due_day
      ? `Day ${it.due_day}`
      : it.linked_debt_name && it.linked_debt_name !== '*snowball*' && it.split_rule === 'auto'
        ? 'Whenever cash is available'
        : it.split_rule === 'debt_snowball'
          ? 'Every payday sweep'
          : it.split_rule === 'flex_remainder'
            ? 'Every payday remainder'
            : it.split_rule === 'cycle_1'
              ? 'Start of month'
              : it.split_rule === 'cycle_2'
                ? 'Mid-month'
                : 'Even across paydays'
    const dueLabel = it.phase !== 'all' ? `${baseDueLabel} · ${it.bucket}` : baseDueLabel
    const isAutoSweep = it.split_rule === 'debt_snowball' || it.split_rule === 'flex_remainder'
    return (
      <div
        key={it.id}
        className="vision-row"
        role="button"
        tabIndex={0}
        onClick={() => { hapticTap(); setEditingItem(it) }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hapticTap(); setEditingItem(it) } }}
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, cursor: 'pointer' }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{it.name}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            {dueLabel}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <b style={{ fontSize: 'var(--fs-sm)', color: isAutoSweep ? 'var(--text-muted)' : undefined }}>
            {isAutoSweep ? 'Auto' : m(money(it.monthly_amount))}
          </b>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); hapticTap(); setEditingItem(it) }}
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
    <>
      {headerBar}
      <div style={{ display: 'grid', gap: 14 }}>
        {confirmNode}{toastNode}

      {/* Plain Human Income Stream Pills (chronological) */}
      <div className="chip-scroll" style={{ padding: '2px 0' }}>
        {data.cycles.map((cv) => {
          const active = cv.cycle.cycle_key === activeCycleView.cycle.cycle_key
          const done = cv.run?.status === 'funded'
          const partial = cv.run?.status === 'draft'
          return (
            <button
              key={cv.cycle.cycle_key}
              onClick={() => { hapticSelect(); setSelectedKey(cv.cycle.cycle_key) }}
              className={`vision-pill ${active ? 'active' : ''}`}
              style={{ flexShrink: 0, fontSize: 'var(--fs-xs)', padding: '9px 15px' }}
            >
              {done && <span style={{ color: '#10b981', fontWeight: 800 }}>✓</span>}
              {partial && <span style={{ color: 'var(--warning)', fontWeight: 800 }}>◐</span>}
              {cv.cycle.short_label}
            </button>
          )
        })}
      </div>

      {/* Deposit & Transfer Recipe Platter */}
      <div className="vision-card" style={{ gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, letterSpacing: '-0.015em' }}>
                {periodHeader.title}
              </span>
              {isFundedLocked ? (
                <span className="liquid-badge income">Done ✓</span>
              ) : isDraftRun ? (
                <span className="liquid-badge warning">Partial · {checkedBuckets.size}/{proposal.buckets.length}</span>
              ) : null}
            </div>
            {periodHeader.note && (
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 2 }}>
                {periodHeader.note}
              </div>
            )}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {isFundedLocked && (
              <>
                <button
                  type="button"
                  className="vision-pill"
                  onClick={() => setEditingFunded(true)}
                  style={{ fontSize: 'var(--fs-2xs)', padding: '5px 10px' }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="vision-pill"
                  onClick={handleUndo}
                  style={{ fontSize: 'var(--fs-2xs)', padding: '5px 10px', color: 'var(--expense-ink)' }}
                >
                  Undo
                </button>
              </>
            )}
            {isDraftRun && !isFundedLocked && (
              <button
                type="button"
                className="vision-pill"
                disabled={busy}
                onClick={handleUndo}
                style={{ fontSize: 'var(--fs-2xs)', padding: '5px 10px', color: 'var(--expense-ink)' }}
              >
                Undo
              </button>
            )}
            <button
              type="button"
              className="vision-pill"
              onClick={openPlanSheet}
              style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}
            >
              Edit Plan
            </button>
          </div>
        </div>

        {/* Deposit Received */}
        <div className="vision-row deposit-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Deposit received</span>
          {isFundedLocked ? (
            <FixedMoney
              amount={parseFloat(depositInput) || 0}
              decimals={2}
              hidden={hidden}
              style={{ fontSize: 'var(--fs-title)', fontWeight: 700, color: 'var(--text-primary)' }}
            />
          ) : (
            <EditableMoney
              value={depositInput}
              onChange={setDepositInput}
              decimals={2}
              placeholder="0.00"
              variant="underline"
              ariaLabel="Deposit received"
              style={{ fontSize: 'var(--fs-title)', fontWeight: 700, color: 'var(--text-primary)' }}
            />
          )}
        </div>

        {proposal.shortfall > 0 && (
          <div className="vision-row" style={{ background: 'var(--warning-soft)', color: 'var(--warning-ink)', fontSize: 'var(--fs-xs)', fontWeight: 600 }}>
            Short by {m(money(proposal.shortfall))} — enter leftover balances or trim a flexible bucket.
          </div>
        )}

        {proposal.phase2_ready && data.phase === 'phase1' && (
          <button className="vision-cta" disabled={busy} onClick={() => handleSetPhase('phase2')} style={{ width: '100%' }}>
            Debt cleared — switch sweep to TFSAs &amp; Reserves
          </button>
        )}

        {/* Transfer Bucket Rows (expand inline — zero page jumps!) */}
        <div style={{ display: 'grid', gap: 8 }}>
          {proposal.buckets.map((b) => {
            const checked = checkedBuckets.has(b.bucket) || isFundedLocked
            const open = expandedBucket === b.bucket
            const isHub = HUB_SET.has(b.bucket) && !b.is_sweep
            const isSweep = !!b.is_sweep
            const loRaw = leftoverInputs[b.bucket] ?? ''
            const loNum = round2(Math.max(0, parseFloat(loRaw) || 0))
            const loMode: LeftoverMode = leftoverModes[b.bucket] ?? DEFAULT_LEFTOVER_MODE[b.bucket] ?? 'roll_over'
            const hasManual = bucketOverrides[b.bucket] !== undefined && bucketOverrides[b.bucket].trim() !== ''
            const valStr = hasManual ? bucketOverrides[b.bucket] : b.amount.toFixed(2)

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
                      display: 'grid',
                      gap: 1,
                    }}
                  >
                    <span style={{ fontSize: 'var(--fs-base)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.bucket}
                    </span>

                    {/* Quiet inline status badges for leftover cash / boosted sweep */}
                    {b.saved_to_goal && b.saved_to_goal > 0 ? (
                      <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--accent)', fontWeight: 600 }}>
                        Sent {m(money(b.saved_to_goal))} less → +{m(money(b.saved_to_goal))} to {data.phase === 'phase1' ? 'debt' : 'HISA'}
                      </span>
                    ) : b.leftover_amount && b.leftover_amount > 0 && b.leftover_mode === 'roll_over' ? (
                      <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', fontWeight: 500 }}>
                        {m(money(b.available_in_account ?? b.amount))} in account
                      </span>
                    ) : isSweep && b.sweep_delta && Math.abs(b.sweep_delta) >= 0.01 ? (
                      <span style={{ fontSize: 'var(--fs-2xs)', color: b.sweep_delta > 0 ? 'var(--accent)' : 'var(--text-muted)', fontWeight: 600 }}>
                        {b.sweep_delta > 0 ? `+${m(money(b.sweep_delta))} boosted` : `${m(money(b.sweep_delta))} adjusted`}
                      </span>
                    ) : null}
                  </button>

                  {isFundedLocked || isSweep ? (
                    <FixedMoney
                      amount={b.amount}
                      decimals={2}
                      hidden={hidden}
                      style={{ fontSize: 'var(--fs-base)', fontWeight: 700, color: 'var(--text-primary)' }}
                    />
                  ) : (
                    <EditableMoney
                      value={valStr}
                      onChange={(v) => setBucketOverrides((prev) => ({ ...prev, [b.bucket]: v }))}
                      onEmptyReset={() => setBucketOverrides((prev) => { const n = { ...prev }; delete n[b.bucket]; return n })}
                      decimals={2}
                      placeholder="0.00"
                      variant="subtle"
                      ariaLabel={`Amount for ${b.bucket}`}
                      style={{ fontSize: 'var(--fs-base)', fontWeight: 700, color: 'var(--text-primary)' }}
                    />
                  )}
                </div>

                {open && (
                  <div style={{ paddingLeft: 35, paddingTop: 8, borderTop: '1px solid var(--border)', display: 'grid', gap: 9 }}>
                    {/* Optional cash still sitting in account -> Send less vs Keep extra */}
                    {isHub && !isFundedLocked && (
                      <div style={{ display: 'grid', gap: 8, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-secondary)' }}>
                            Cash still in account? <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span>
                          </span>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {(loNum > 0 || hasManual) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setLeftoverInputs((p) => ({ ...p, [b.bucket]: '' }))
                                  setBucketOverrides((p) => { const n = { ...p }; delete n[b.bucket]; return n })
                                }}
                                style={{ background: 'none', border: 'none', padding: 0, fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)', cursor: 'pointer' }}
                              >
                                Reset
                              </button>
                            )}
                            <EditableMoney
                              value={loRaw}
                              onChange={(v) => {
                                setBucketOverrides((p) => { const n = { ...p }; delete n[b.bucket]; return n })
                                setLeftoverInputs((p) => ({ ...p, [b.bucket]: v }))
                              }}
                              decimals="auto"
                              placeholder="0"
                              variant="pill"
                              ariaLabel={`Cash still in ${b.bucket}`}
                              style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-primary)' }}
                            />
                          </div>
                        </div>

                        {loNum > 0 && (
                          <div style={{ display: 'grid', gap: 6 }}>
                            <div className="liquid-seg" style={{ justifySelf: 'start' }}>
                              <button
                                type="button"
                                className={loMode === 'top_up' ? 'active' : ''}
                                onClick={() => setAccountLeftoverMode(b.bucket, 'top_up')}
                                style={{ fontSize: 'var(--fs-xs)', padding: '5px 12px' }}
                              >
                                Send less
                              </button>
                              <button
                                type="button"
                                className={loMode === 'roll_over' ? 'active' : ''}
                                onClick={() => setAccountLeftoverMode(b.bucket, 'roll_over')}
                                style={{ fontSize: 'var(--fs-xs)', padding: '5px 12px' }}
                              >
                                Keep extra
                              </button>
                            </div>
                            <div style={{ fontSize: 'var(--fs-2xs)', color: loMode === 'top_up' ? 'var(--accent)' : 'var(--text-muted)', lineHeight: 1.4 }}>
                              {loMode === 'top_up'
                                ? `Send only ${m(money(b.amount))} (refills back to ${m(money(b.planned_amount ?? b.amount))}) · extra +${m(money(b.saved_to_goal ?? 0))} goes straight to ${data.phase === 'phase1' ? 'debt' : 'HISA'}.`
                                : `Still send ${m(money(b.amount))} · gives you ${m(money(b.available_in_account ?? b.amount))} total in ${b.bucket}.`}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Line items inside this account / bucket */}
                    <div style={{ display: 'grid', gap: 5 }}>
                      {b.items.map((it, idx) => (
                        <div key={`${it.name}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                          <span>
                            {it.name}
                            {it.due_day ? ` · Day ${it.due_day}` : ''}
                            {it.wipes_out_debt ? ' · paid off ✓' : ''}
                          </span>
                          <FixedMoney
                            amount={it.amount}
                            decimals="auto"
                            hidden={hidden}
                            style={{ fontWeight: 600, color: 'var(--text-secondary)' }}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {data.cycles.length > 0 && data.cycles.every((c) => c.run?.status === 'funded') && (
        <button
          type="button"
          className="vision-pill"
          onClick={() => switchMonth(1)}
          style={{ justifySelf: 'center', fontSize: 'var(--fs-xs)', padding: '9px 16px', color: 'var(--accent)', fontWeight: 700 }}
        >
          {monthLongLabel(month)} complete · Open {monthLongLabel(addMonthsYM(month, 1))} →
        </button>
      )}

      {confirmAllocOpen && createPortal(
        (() => {
          const isPartial = checkedBuckets.size > 0 && !allChecked
          const selectedBuckets = isPartial
            ? proposal.buckets.filter((b) => checkedBuckets.has(b.bucket))
            : proposal.buckets
          const totalAmt = round2(selectedBuckets.reduce((s, b) => s + b.amount, 0))
          return (
            <div className="modal-backdrop" onClick={() => setConfirmAllocOpen(false)}>
              <div className="modal-card glass" style={{ width: 'min(420px, 100%)', display: 'grid', gap: 14 }} onClick={(e) => e.stopPropagation()}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 'var(--fs-lg)', fontWeight: 700, letterSpacing: '-0.015em' }}>
                    {isPartial
                      ? `Confirm ${checkedBuckets.size} of ${proposal.buckets.length} Allocated`
                      : 'Confirm Allocation'}
                  </h2>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 3 }}>
                    {activeCycleView.cycle.short_label} · {periodHeader.title}
                  </div>
                </div>

                <div className="vision-row" style={{ display: 'grid', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                  {selectedBuckets.map((b) => (
                    <div key={b.bucket} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 'var(--fs-sm)' }}>
                      <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.bucket}</span>
                      <FixedMoney amount={b.amount} decimals={2} hidden={hidden} style={{ fontWeight: 700 }} />
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, paddingTop: 6, marginTop: 2, borderTop: '1px solid var(--border)', fontSize: 'var(--fs-sm)' }}>
                    <span style={{ fontWeight: 600 }}>Total</span>
                    <FixedMoney amount={totalAmt} decimals={2} hidden={hidden} style={{ fontWeight: 700 }} />
                  </div>
                </div>

                {isPartial ? (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <button
                      type="button"
                      className="vision-cta"
                      disabled={busy}
                      style={{ width: '100%' }}
                      onClick={() => { setConfirmAllocOpen(false); saveAllocation('partial_draft') }}
                    >
                      Save {checkedBuckets.size} of {proposal.buckets.length} Allocated ✓
                    </button>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="vision-pill"
                        disabled={busy}
                        style={{ fontSize: 'var(--fs-xs)', padding: '7px 12px' }}
                        onClick={() => { setConfirmAllocOpen(false); saveAllocation('close_partial') }}
                      >
                        Close with {checkedBuckets.size} only
                      </button>
                      <button
                        type="button"
                        className="vision-pill"
                        disabled={busy}
                        style={{ fontSize: 'var(--fs-xs)', padding: '7px 12px' }}
                        onClick={() => { setConfirmAllocOpen(false); saveAllocation('all') }}
                      >
                        Mark all {proposal.buckets.length}
                      </button>
                      <button
                        type="button"
                        className="vision-pill"
                        style={{ fontSize: 'var(--fs-xs)', padding: '7px 12px' }}
                        onClick={() => setConfirmAllocOpen(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="vision-pill"
                      onClick={() => setConfirmAllocOpen(false)}
                      style={{ padding: '12px 18px' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="vision-cta"
                      disabled={busy}
                      style={{ flex: 1 }}
                      onClick={() => { setConfirmAllocOpen(false); saveAllocation('all') }}
                    >
                      Confirm Allocated ✓
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        })(),
        document.body
      )}

      {/* In-Place 2027 Plan Sheet (Unified 4 Accounts | Debt & Wealth) */}
      {planSheetOpen && createPortal(
        <div className="modal-backdrop" onClick={() => { setPlanSheetOpen(false); setEditingItem(null) }}>
          <div className="modal-card glass modal-tall" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>2027 Plan</h2>
              <button className="modal-x" onClick={() => { setPlanSheetOpen(false); setEditingItem(null) }}>Done</button>
            </div>

            <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              <div className="liquid-seg">
                <button className={planTab === 'accounts' ? 'active' : ''} onClick={() => { hapticSelect(); setPlanTab('accounts'); setEditingItem(null) }}>
                  Accounts
                </button>
                <button className={planTab === 'goals' ? 'active' : ''} onClick={() => { hapticSelect(); setPlanTab('goals'); setEditingItem(null) }}>
                  Debt &amp; Wealth
                </button>
              </div>
              <button className="vision-pill" onClick={() => setEditingItem('new')} style={{ fontSize: 'var(--fs-xs)' }}>
                <Plus size={13} /> Add line
              </button>
            </div>

            <div className="modal-scroll-body" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
              {editingItem === 'new' && (
                <InlinePlanForm
                  key="new"
                  defaultPhase={planTab === 'goals' ? data.phase : 'all'}
                  funds={data.funds}
                  debts={data.debts}
                  busy={busy}
                  onSave={handleSaveItem}
                  onCancel={() => setEditingItem(null)}
                />
              )}

              {planTab === 'accounts' && (
                <div style={{ display: 'grid', gap: 12 }}>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', padding: '0 4px', lineHeight: 1.45 }}>
                    Every paycheque funds dated bills on time, divides steady living evenly across all 4 regular paydays, and sweeps every leftover dollar to debt or savings.
                  </div>
                  {accountGroups.map((g) => (
                    <div key={g.name} className="vision-card" style={{ padding: 14, gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>{g.name}</span>
                        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--accent)' }}>{m(money(g.total))}/mo</span>
                      </div>
                      <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>{g.caption}</div>
                      <div style={{ display: 'grid', gap: 6 }}>
                        {g.items.map(renderPlanRow)}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {planTab === 'goals' && (
                <div style={{ display: 'grid', gap: 12 }}>
                  {/* Now: Paying Off Debt */}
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
                      RBC Loan ($141 × 2 PADs on Days 2 &amp; 17) funds straight into Bills Hub, Land Jacqueville 🇨🇮 (~$600 FX-adjustable) plugs in automatically where payday cash is most available, and every remaining dollar sweeps smallest-balance-first until debt is $0.
                    </div>
                    <div style={{ display: 'grid', gap: 6 }}>
                      {debtPlanItems.map(renderPlanRow)}
                    </div>
                  </div>

                  {/* After Debt Is $0 */}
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
                      Once non-mortgage debt hits $0, every payday&apos;s surplus shifts to TFSAs, Travel &amp; Emergency HISA.
                    </div>
                    <div style={{ display: 'grid', gap: 6 }}>
                      {wealthPlanItems.map(renderPlanRow)}
                    </div>
                    {data.phase === 'phase1' && (
                      <button className="vision-pill" disabled={busy} onClick={() => handleSetPhase('phase2')} style={{ justifySelf: 'start', fontSize: 'var(--fs-xs)', marginTop: 2 }}>
                        Switch to After-Debt Plan
                      </button>
                    )}
                  </div>

                  {/* CCB -> Noah RESP */}
                  <div className="vision-card" style={{ padding: 14, gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>CCB · Noah RESP</span>
                      <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', fontWeight: 600 }}>Monthly</span>
                    </div>
                    <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      Canada Child Benefit arrives on the 20th and goes straight to Noah&apos;s RESP.
                    </div>
                    <div style={{ display: 'grid', gap: 6 }}>
                      {ccbItems.map(renderPlanRow)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
      </div>
    </>
  )
}

function InlinePlanForm({
  item,
  defaultPhase,
  funds,
  debts,
  busy,
  onSave,
  onDelete,
  onCancel,
}: {
  item?: Partial<AllocationPlanItem>
  defaultPhase: 'all' | 'phase1' | 'phase2'
  funds: { id: string; name: string }[]
  debts: DebtBalance[]
  busy: boolean
  onSave: (p: Partial<AllocationPlanItem>) => void
  onDelete?: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(item?.name ?? '')
  const [category] = useState(item?.category ?? 'Housing')
  const [bucket, setBucket] = useState(item?.bucket ?? 'Bills Hub')
  const [monthly, setMonthly] = useState(item?.monthly_amount != null ? String(item.monthly_amount) : '')
  const [dueDay, setDueDay] = useState(item?.due_day != null ? String(item.due_day) : '')
  const [cycle1Amount, setCycle1Amount] = useState(item?.cycle_1_amount != null ? String(item.cycle_1_amount) : '')
  const [streamKey] = useState(item?.stream_key ?? 'household')
  const [phase, setPhase] = useState<'all' | 'phase1' | 'phase2'>(item?.phase ?? defaultPhase)
  const [splitRule, setSplitRule] = useState<string>(item?.split_rule ?? 'auto')
  const [fundId, setFundId] = useState(item?.linked_fund_id ?? '')
  const [debtName, setDebtName] = useState(item?.linked_debt_name ?? '')

  const isAutoSweep = splitRule === 'debt_snowball' || splitRule === 'flex_remainder'
  const bucketOptions = item?.bucket && !(ALL_PLAN_BUCKETS as readonly string[]).includes(item.bucket)
    ? [item.bucket, ...ALL_PLAN_BUCKETS]
    : [...ALL_PLAN_BUCKETS]
  const debtOptions = item?.linked_debt_name
    && item.linked_debt_name !== '*snowball*'
    && !debts.some((d) => d.name === item.linked_debt_name)
    ? [{ name: item.linked_debt_name, remaining: 0 }, ...debts]
    : debts

  const labelStyle = { fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)', paddingLeft: 2 } as const

  return (
    <div className="vision-card" style={{ padding: 14, gap: 10 }}>
      <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--text-muted)' }}>
        {item?.id ? `Edit “${item.name}”` : 'New plan line'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Name</span>
          <input className="vision-input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Account / Bucket</span>
          <select className="vision-input" value={bucket} onChange={(e) => setBucket(e.target.value)}>
            {bucketOptions.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        {isAutoSweep ? (
          <label style={{ display: 'grid', gap: 3 }}>
            <span style={labelStyle}>Amount</span>
            <input className="vision-input" disabled value="Auto · remaining payday cash" style={{ opacity: 0.72 }} />
          </label>
        ) : (
          <label style={{ display: 'grid', gap: 3 }}>
            <span style={labelStyle}>Monthly $</span>
            <input className="vision-input" type="number" step="0.01" placeholder="0.00" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
          </label>
        )}
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Due day (optional)</span>
          <input className="vision-input" type="number" min="1" max="31" placeholder="None" value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
        </label>
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Active phase</span>
          <select className="vision-input" value={phase} onChange={(e) => setPhase(e.target.value as 'all' | 'phase1' | 'phase2')}>
            <option value="all">Every month (Accounts)</option>
            <option value="phase1">While paying off debt</option>
            <option value="phase2">After debt is $0</option>
          </select>
        </label>
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Timing</span>
          <select className="vision-input" value={splitRule} onChange={(e) => setSplitRule(e.target.value)}>
            <option value="auto">Auto (on-time / even)</option>
            <option value="cycle_1">Start of month</option>
            <option value="cycle_2">Mid-month</option>
            <option value="custom_c1">Weighted</option>
            <option value="debt_snowball">Debt snowball sweep</option>
            <option value="flex_remainder">Auto remainder sweep</option>
            <option value="monthly">Monthly (CCB)</option>
          </select>
        </label>
        {splitRule === 'custom_c1' && (
          <label style={{ display: 'grid', gap: 3, gridColumn: '1 / -1' }}>
            <span style={labelStyle}>First payday amount $</span>
            <input className="vision-input" type="number" step="0.01" placeholder="0.00" value={cycle1Amount} onChange={(e) => setCycle1Amount(e.target.value)} />
          </label>
        )}
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Reserve link</span>
          <select className="vision-input" value={fundId} onChange={(e) => setFundId(e.target.value)}>
            <option value="">No reserve link</option>
            {funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 3 }}>
          <span style={labelStyle}>Debt link</span>
          <select className="vision-input" value={debtName} onChange={(e) => setDebtName(e.target.value)}>
            <option value="">No debt link</option>
            <option value="*snowball*">Smallest-balance snowball</option>
            {debtOptions.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
          </select>
        </label>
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
            monthly_amount: isAutoSweep ? (item?.monthly_amount ?? 0) : (parseFloat(monthly) || 0),
            due_day: dueDay ? Number(dueDay) : null,
            stream_key: bucket === 'Noah RESP' ? 'ccb' : streamKey === 'ccb' ? 'household' : streamKey,
            phase: bucket === 'Noah RESP' ? 'all' : phase,
            split_rule: (bucket === 'Noah RESP' ? 'monthly' : splitRule) as any,
            linked_fund_id: fundId || null,
            linked_debt_name: debtName || null,
            cycle_1_amount: splitRule === 'custom_c1' && cycle1Amount.trim() !== '' ? (parseFloat(cycle1Amount) || 0) : null,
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
