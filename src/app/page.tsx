'use client'

import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import NetWorthCard from '@/components/NetWorthCard'
import AllocateView from '@/components/AllocateView'

export default function HomePage() {
  return (
    <div className="bg-aurora">
      <div className="wrap">
        <header className="top" style={{ marginBottom: 16 }}>
          <NotificationBell />
          <PagePill current="allocate" />
          <HeaderNav current="allocate" />
        </header>

        <div style={{ display: 'grid', gap: 16 }}>
          <NetWorthCard />
          <AllocateView />
        </div>
      </div>
    </div>
  )
}
