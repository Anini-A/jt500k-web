'use client'

import { useEffect, useLayoutEffect, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, RotateCw } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { today } from '@/lib/date'
import { useLockScroll } from '@/lib/lockScroll'
import { usePrivacy } from '@/lib/privacy'
import { useCountUp } from '@/lib/useCountUp'

interface NW {
  netWorth: number
  holdingsValue: number
  cashValue: number
  debts: number
  optionsValue?: number
  liquidCashValue?: number
  liquidNetWorth?: number
  homeValue?: number | null
  mortgageBalance?: number | null
  homeEquity?: number | null
  allInNetWorth?: number
}

type Basis = 'total' | 'liquid' | 'home'

const money0 = (n: number) =>
  Math.round(n).toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    maximumFractionDigits: 0,
  })

// No-op on the server, runs before paint in the browser.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

const shortGoal = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`)

export default function NetWorthCard() {
  const { m } = usePrivacy()
  const [nwData, setNwData] = useState<NW | null>(null)
  // First render must match the server; apply the cached value right after hydration.
  useIsoLayoutEffect(() => { const c = cachedValue<NW>('/api/networth'); if (c) setNwData(c) }, [])
  const [goal, setGoal] = useState(500000)
  const [monthlyPace, setMonthlyPace] = useState(4500)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [basis, setBasis] = useState<Basis>('total')
  const [refreshing, setRefreshing] = useState(false)
  const [refreshMsg, setRefreshMsg] = useState('')
  useLockScroll(sheetOpen)

  const load = useCallback(() => {
    getJSON('/api/networth')
      .then((d) => { if (d && !d.error) setNwData(d) })
      .catch(() => {})
    getJSON('/api/settings')
      .then((s) => { if (s && !s.error && s.goalAmount) setGoal(Number(s.goalAmount)) })
      .catch(() => {})
    getJSON('/api/charts')
      .then((c) => {
        if (c && Number(c.plannedMonthlyWealthPace) > 0) setMonthlyPace(Number(c.plannedMonthlyWealthPace))
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    try {
      const b = localStorage.getItem('jt-nw-basis')
      if (b === 'total' || b === 'liquid' || b === 'home') setBasis(b)
    } catch { /* ignore */ }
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

  const chooseBasis = (b: Basis) => {
    setBasis(b)
    try { localStorage.setItem('jt-nw-basis', b) } catch { /* ignore */ }
  }

  const refreshPrices = async () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshMsg('')
    try {
      const res = await fetch('/api/holdings/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ today: today() }),
      })
      const d = await res.json().catch(() => ({}))
      load()
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      setRefreshMsg(res.ok && d.updated ? `Updated ${d.updated} holding${d.updated === 1 ? '' : 's'}` : 'Showing latest saved prices')
    } catch {
      setRefreshMsg('Could not reach price feed')
    } finally {
      setRefreshing(false)
    }
  }

  const activeValue = nwData
    ? basis === 'liquid'
      ? (nwData.liquidNetWorth ?? nwData.netWorth)
      : basis === 'home'
        ? (nwData.allInNetWorth ?? nwData.netWorth)
        : nwData.netWorth
    : 0
  const headlineValue = useCountUp(nwData ? nwData.netWorth : 0)
  const pct = goal > 0 ? Math.min(100, Math.max(0, Math.round(((nwData?.netWorth ?? 0) / goal) * 100))) : 0

  // Simple 7%/yr ETA to $500K for the detail sheet
  const etaYear = (() => {
    if (!nwData || nwData.netWorth >= goal) return 'Reached'
    let bal = nwData.netWorth
    const mRate = Math.pow(1.07, 1 / 12) - 1
    for (let m = 1; m <= 360; m++) {
      bal = bal * (1 + mRate) + monthlyPace
      if (bal >= goal) {
        const dt = new Date()
        dt.setMonth(dt.getMonth() + m)
        return `Est. ${dt.getFullYear()}`
      }
    }
    return 'Long-term'
  })()

  const basisSubtitle = basis === 'liquid'
    ? `Excludes ${m(money0(nwData?.optionsValue || 0))} employer stock options`
    : basis === 'home'
      ? nwData?.homeEquity != null
        ? `Includes ${m(`${nwData.homeEquity >= 0 ? '+' : '−'}${money0(Math.abs(nwData.homeEquity))}`)} home equity`
        : 'Add valuation in Settings to include home equity'
      : 'Investments + Stock Options − Debt'

  return (
    <>
      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        className="vision-card"
        style={{ width: '100%', textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}
        aria-label="Open net worth breakdown"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Net Worth</span>
          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            {pct}% of {shortGoal(goal)} <ChevronRight size={14} />
          </span>
        </div>

        <div style={{ fontSize: 'var(--fs-hero)', fontWeight: 700, letterSpacing: '-0.03em', marginTop: 4, lineHeight: 1.1 }}>
          {nwData ? m(money0(headlineValue)) : <span className="skeleton" style={{ width: 180, height: '0.9em' }} />}
        </div>

        <div className="vision-bar-track" style={{ marginTop: 14, width: '100%' }}>
          <div className="vision-bar-fill" style={{ width: `${pct}%` }} />
        </div>
      </button>

      {sheetOpen && nwData && createPortal(
        <div className="modal-backdrop" onClick={() => setSheetOpen(false)}>
          <div className="modal-card glass" style={{ width: 'min(480px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Net Worth Breakdown</h2>
              <button className="modal-x" onClick={() => setSheetOpen(false)}>Done</button>
            </div>

            <div className="liquid-seg" style={{ marginBottom: 16 }}>
              <button className={basis === 'total' ? 'active' : ''} onClick={() => chooseBasis('total')}>Total</button>
              {(nwData.optionsValue ?? 0) > 0 && (
                <button className={basis === 'liquid' ? 'active' : ''} onClick={() => chooseBasis('liquid')}>Liquid</button>
              )}
              <button className={basis === 'home' ? 'active' : ''} onClick={() => chooseBasis('home')}>With Home</button>
            </div>

            <div style={{ fontSize: 'var(--fs-hero)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              {m(money0(activeValue))}
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 4, marginBottom: 18 }}>
              {basisSubtitle}
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-base)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Investments</span>
                <b>{m(money0(nwData.holdingsValue))}</b>
              </div>
              <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-base)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Stock Options &amp; Other</span>
                <b>{m(money0(nwData.cashValue))}</b>
              </div>
              <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-base)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Remaining Debt</span>
                <b style={{ color: 'var(--expense-ink)' }}>{m(`−${money0(nwData.debts)}`)}</b>
              </div>
              <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-base)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Goal ({shortGoal(goal)})</span>
                <b style={{ color: 'var(--accent)' }}>{pct}% · {etaYear}</b>
              </div>
            </div>

            <button
              className="vision-cta"
              onClick={refreshPrices}
              disabled={refreshing}
              style={{ width: '100%', marginTop: 18 }}
            >
              <RotateCw size={15} style={{ animation: refreshing ? 'spin 0.8s linear infinite' : 'none' }} />
              {refreshing ? 'Refreshing prices…' : 'Refresh Live Prices'}
            </button>
            {refreshMsg && (
              <div style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: 8 }}>
                {refreshMsg}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
