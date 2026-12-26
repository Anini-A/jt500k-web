'use client'

import { useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { List, Wallet, Clock, Sparkles } from 'lucide-react'
import { nav, type PageKey } from '@/lib/nav'
import { getJSON } from '@/lib/fresh'
import { hapticSelect } from '@/lib/haptics'
import ChatWidget from './ChatWidget'

const ITEMS: { key: PageKey; label: string; href: string; Icon: typeof List }[] = [
  { key: 'allocate', label: 'Allocate', href: '/', Icon: List },
  { key: 'balances', label: 'Balances', href: '/balances', Icon: Wallet },
  { key: 'history', label: 'History', href: '/history', Icon: Clock },
]

const PAGE_POS: Record<PageKey, number> = { allocate: 0, balances: 1, history: 2 }

export default function BottomNav() {
  const pathname = usePathname()
  const router = useRouter()
  const [chatOpen, setChatOpen] = useState(false)

  const current: PageKey =
    pathname.startsWith('/balances') || pathname.startsWith('/wealth') ? 'balances'
      : pathname.startsWith('/history') || pathname.startsWith('/transactions') ? 'history'
      : 'allocate'

  const warm = (key: PageKey) => {
    if (key === current) return
    if (key === 'allocate') getJSON('/api/allocations').catch(() => {})
    if (key === 'balances') { getJSON('/api/debts').catch(() => {}); getJSON('/api/sinking-funds').catch(() => {}) }
    if (key === 'history') getJSON('/api/data').catch(() => {})
  }

  const go = (key: PageKey, href: string) => {
    if (key === current) return
    hapticSelect()
    nav.dir = PAGE_POS[key] > PAGE_POS[current] ? 1 : -1
    router.push(href)
  }

  return (
    <>
      <nav className="bottom-nav" aria-label="Sections">
        <div className="nav-pill" style={{ ['--i' as string]: PAGE_POS[current] }}>
          <span className="nav-indicator" aria-hidden="true" />
          {ITEMS.map((it) => {
            const Icon = it.Icon
            const active = it.key === current
            return (
              <button
                key={it.key}
                onClick={() => go(it.key, it.href)}
                onTouchStart={() => warm(it.key)}
                onMouseDown={() => warm(it.key)}
                className={active ? 'active' : ''}
                aria-label={it.label}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={19} strokeWidth={active ? 2.3 : 1.9} />
                <span className="nav-label">{it.label}</span>
              </button>
            )
          })}
        </div>
        <button className="nav-fab" aria-label="Ask AI" title="Ask AI" onClick={() => setChatOpen(true)}>
          <Sparkles size={18} />
          <span className="nav-fab-label">Ask</span>
        </button>
      </nav>
      {chatOpen && <ChatWidget onClose={() => setChatOpen(false)} />}
    </>
  )
}
