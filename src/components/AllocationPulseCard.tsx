'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { Flame, ArrowRight, PartyPopper } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { monthLongLabel } from '@/lib/allocations'

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

export default function AllocationPulseCard() {
  const [data, setData] = useState<any>(() => cachedValue<any>('/api/allocations'))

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

  if (!data) return null
  const proj = data.debtProjection
  const ms = data.monthSummary
  const totalRem = Number(proj?.total_remaining) || 0
  const debtFree = totalRem <= 0.009
  const nextDebt = proj?.debts?.[0] || null

  // Visual progress against initial Jan 2027 baseline (~$18K) or paid-off state
  const baseline = Math.max(18000, totalRem)
  const pct = debtFree ? 100 : Math.min(98, Math.max(4, Math.round(((baseline - totalRem) / baseline) * 100)))

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {debtFree ? <PartyPopper size={14} /> : <Flame size={14} />}
          {debtFree ? 'Non-mortgage debt cleared' : 'Debt-free countdown'}
        </span>
        <span className={`liquid-badge ${debtFree ? 'income' : 'warning'}`}>
          {debtFree ? 'Phase 2 ready' : proj?.debt_free_month ? `ETA ${monthLongLabel(proj.debt_free_month)}` : 'Active'}
        </span>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--fs-card)', fontWeight: 800, letterSpacing: '-0.03em', color: debtFree ? 'var(--income)' : 'var(--text-primary)' }}>
          {debtFree ? '$0 remaining' : money(totalRem)}
        </div>
        {!debtFree && nextDebt && (
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
            Next target: <b style={{ color: 'var(--text-primary)' }}>{nextDebt.name.replace(/^JH Margin - /i, '')}</b> ({money(nextDebt.starting_remaining)})
          </div>
        )}
      </div>

      <div style={{ height: 10, borderRadius: 'var(--radius-pill)', background: 'var(--seg-track)', overflow: 'hidden', marginTop: 12, border: '1px solid var(--border)' }}>
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            borderRadius: 'var(--radius-pill)',
            background: debtFree
              ? 'linear-gradient(90deg, var(--income), #0f8a5f)'
              : 'linear-gradient(90deg, var(--warning), var(--accent), var(--income))',
            transition: 'width 0.45s cubic-bezier(.22, .9, .3, 1)',
          }}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 14 }}>
        <div className="liquid-well" style={{ textAlign: 'center', padding: '10px 8px' }}>
          <div className="stat-label" style={{ fontSize: 10 }}>Cycles Funded</div>
          <div style={{ fontWeight: 800, fontSize: 'var(--fs-stat)', marginTop: 2 }}>{ms.funded_cycles}/{ms.total_cycles}</div>
        </div>
        <div className="liquid-well" style={{ textAlign: 'center', padding: '10px 8px' }}>
          <div className="stat-label" style={{ fontSize: 10 }}>Debt Paid</div>
          <div style={{ fontWeight: 800, fontSize: 'var(--fs-stat)', marginTop: 2, color: 'var(--warning-ink)' }}>{money(ms.funded_debt)}</div>
        </div>
        <div className="liquid-well" style={{ textAlign: 'center', padding: '10px 8px' }}>
          <div className="stat-label" style={{ fontSize: 10 }}>RESP &amp; Reserves</div>
          <div style={{ fontWeight: 800, fontSize: 'var(--fs-stat)', marginTop: 2, color: 'var(--savings-ink)' }}>{money(ms.funded_wealth)}</div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 14 }}>
        <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
          {data.phase === 'phase1'
            ? `Unlocks ${money(proj?.monthly_unlocked || 3914)}/mo once debt hits $0`
            : 'Phase 2 active: TFSAs, Travel & Emergency HISA'}
        </span>
        <Link href="/wealth" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Debts <ArrowRight size={13} />
        </Link>
      </div>
    </div>
  )
}
