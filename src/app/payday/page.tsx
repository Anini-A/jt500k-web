'use client'

import { Suspense } from 'react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import PaydayWorkspace from '@/components/PaydayWorkspace'

export default function PaydayPage() {
  return (
    <div className="bg-aurora">
      <div className="wrap">
        <header className="top">
          <NotificationBell />
          <PagePill current="payday" />
          <HeaderNav current="payday" />
        </header>

        <Suspense fallback={<div className="liquid-card"><div className="skel skel-row" /></div>}>
          <PaydayWorkspace />
        </Suspense>
      </div>
    </div>
  )
}
