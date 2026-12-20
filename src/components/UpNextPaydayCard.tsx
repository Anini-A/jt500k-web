'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { ArrowRight, CalendarCheck2, Sparkles, CheckCircle2 } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { shortDateLabel, monthLongLabel, type CycleProposal, type PaydayCycle } from '@/lib/allocations'

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

interface AllocPayload {
  month: string
  phase: 'phase1' | 'phase2'
  upNext: { cycle: PaydayCycle; proposal: CycleProposal } | null
  cycles: { cycle: PaydayCycle; run: any | null; proposal: CycleProposal }[]
  debtProjection: { total_remaining: number; debt_free_month: string | null; debts: { name: string; starting_remaining: number; payoff_month: string | null }[]; monthly_unlocked: number }
  monthSummary: { funded_cycles: number; total_cycles: number; funded_living: number; funded_debt: number; funded_wealth: number }
  is_pre_launch: boolean
}

export default function UpNextPaydayCard() {
  const [data, setData] = useState<AllocPayload | null>(() => cachedValue<AllocPayload>('/api/allocations'))

  const load = useCallback(() => {
    getJSON('/api/allocations')
      .then((d) => { if (d && !d.error) setData(d) })
      .catch(() => {})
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

  if (!data?.upNext) {
    return (
      <div className="liquid-card">
        <span className="skeleton" style={{ width: 140, height: 12 }} />
        <span className="skeleton" style={{ width: '70%', height: 26, marginTop: 10 }} />
        <span className="skeleton" style={{ width: '100%', height: 48, marginTop: 14, borderRadius: 'var(--radius-lg)' }} />
      </div>
    )
  }

  const { cycle, proposal } = data.upNext
  const previewBuckets = proposal.buckets.slice(0, 5)
  const nextGoal = data.cycles.find(
    (c) => c.cycle.cycle_key !== cycle.cycle_key && !c.run && c.cycle.role === 'goals',
  )

  return (
    <div className="liquid-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <CalendarCheck2 size={14} /> Up next payday · {monthLongLabel(cycle.month)}
        </span>
        <span className={`liquid-badge ${cycle.is_bonus_paycheque ? 'income' : 'accent'}`}>
          {cycle.is_bonus_paycheque ? <><Sparkles size={11} /> Bonus 3rd Pay</> : shortDateLabel(cycle.pay_date)}
        </span>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap', marginTop: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 'var(--fs-title)', fontWeight: 800, letterSpacing: '-0.025em', lineHeight: 1.2 }}>
            {cycle.label}
          </div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)', marginTop: 4 }}>
            {proposal.headline_note}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="stat-label" style={{ textTransform: 'none', letterSpacing: 0 }}>Default pay</div>
          <div style={{ fontSize: 'var(--fs-card)', fontWeight: 800, letterSpacing: '-0.03em' }}>
            {money(cycle.default_amount)}
          </div>
        </div>
      </div>

      {/* Quick bucket recipe pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
        {previewBuckets.map((b) => (
          <div
            key={b.bucket}
            className="liquid-well"
            style={{ padding: '8px 12px', display: 'inline-flex', alignItems: 'baseline', gap: 8, borderRadius: 'var(--radius-pill)' }}
          >
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', fontWeight: 600 }}>{b.bucket}</span>
            <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 800, color: b.is_flex ? 'var(--income-ink)' : 'var(--text-primary)' }}>
              {money(b.amount)}
            </span>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginTop: 18 }}>
        <Link href={`/payday?month=${cycle.month}&cycle=${cycle.cycle_key}`} className="liquid-cta">
          Open Payday Split <ArrowRight size={16} />
        </Link>
        {nextGoal ? (
          <Link
            href={`/payday?month=${nextGoal.cycle.month}&cycle=${nextGoal.cycle.cycle_key}`}
            style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            Next debt payday: <b style={{ color: 'var(--text-primary)' }}>{shortDateLabel(nextGoal.cycle.pay_date)}</b>
          </Link>
        ) : (
          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--income-ink)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <CheckCircle2 size={14} /> {data.monthSummary.funded_cycles}/{data.monthSummary.total_cycles} funded
          </span>
        )}
      </div>
    </div>
  )
}
