'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Plus, ArrowRight } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import JourneyCard from '@/components/JourneyCard'
import UpNextPaydayCard from '@/components/UpNextPaydayCard'
import AllocationPulseCard from '@/components/AllocationPulseCard'
import UpcomingBills from '@/components/UpcomingBills'
import { today } from '@/lib/date'
import { HISTORY_CUTOVER_DATE } from '@/lib/allocations'

export default function Home() {
  const [isDecCloseout, setIsDecCloseout] = useState(false)

  useEffect(() => {
    setIsDecCloseout(today() <= HISTORY_CUTOVER_DATE)
  }, [])

  return (
    <div className="bg-aurora">
      <div className="wrap">
        <header className="top">
          <NotificationBell />
          <PagePill current="home" />
          <HeaderNav current="home" />
        </header>

        {/* Hero Net Worth + ETA to $500K */}
        <section className="block">
          <JourneyCard />
        </section>

        {/* Dec 20–31, 2026 close-out bridge (automatically disappears Jan 1, 2027) */}
        {isDecCloseout && (
          <section className="block">
            <div className="liquid-well" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>
                <b style={{ color: 'var(--text-primary)' }}>Closing out December 2026?</b> Finish logging final Dec items before the Jan 1 allocation cutover.
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <button
                  className="chip"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'inherit' }}
                  onClick={() => window.dispatchEvent(new CustomEvent('open-add-transaction'))}
                >
                  <Plus size={14} /> Log Dec item
                </button>
                <Link href="/history" className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Ledger <ArrowRight size={13} />
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* Up Next Payday — Hero Liquid Glass Action */}
        <section className="block">
          <UpNextPaydayCard />
        </section>

        {/* Debt-Free Countdown & 2027 Execution Pulse */}
        <section className="block">
          <AllocationPulseCard />
        </section>

        {/* Upcoming Dated Bills Runway */}
        <section className="block">
          <UpcomingBills />
        </section>

        <footer style={{ textAlign: 'center', marginTop: 28, paddingBottom: 12 }}>
          <div className="stat-label" style={{ textTransform: 'none', letterSpacing: 0 }}>
            Allocation-first household plan · 2027+
          </div>
        </footer>
      </div>
    </div>
  )
}
