'use client'

import { useState } from 'react'
import { Banknote, LineChart, Users } from 'lucide-react'
import HeaderNav from '@/components/HeaderNav'
import PagePill from '@/components/PagePill'
import NotificationBell from '@/components/NotificationCenter'
import DebtManager from '@/components/DebtManager'
import InvestmentsPanel from '@/components/InvestmentsPanel'
import ProfilePanel from '@/components/ProfilePanel'

type WealthTab = 'debts' | 'investments' | 'household'

export default function WealthPage() {
  const [tab, setTab] = useState<WealthTab>('debts')

  return (
    <div className="bg-aurora">
      <div className="wrap">
        <header className="top">
          <NotificationBell />
          <PagePill current="wealth" />
          <HeaderNav current="wealth" />
        </header>

        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18 }}>
          <div className="liquid-seg" role="tablist" aria-label="Wealth sections">
            <button className={tab === 'debts' ? 'active' : ''} onClick={() => setTab('debts')}>
              <Banknote size={15} /> Debt Snowball
            </button>
            <button className={tab === 'investments' ? 'active' : ''} onClick={() => setTab('investments')}>
              <LineChart size={15} /> Investments &amp; Room
            </button>
            <button className={tab === 'household' ? 'active' : ''} onClick={() => setTab('household')}>
              <Users size={15} /> Household
            </button>
          </div>
        </div>

        {tab === 'debts' && <DebtManager />}
        {tab === 'investments' && <InvestmentsPanel />}
        {tab === 'household' && <ProfilePanel />}
      </div>
    </div>
  )
}
