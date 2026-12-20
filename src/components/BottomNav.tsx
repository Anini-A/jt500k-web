'use client'

import { useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Home, CalendarCheck2, TrendingUp, History, Sparkles } from 'lucide-react'
import { nav, type PageKey } from '@/lib/nav'
import { getJSON } from '@/lib/fresh'
import { hapticSelect } from '@/lib/haptics'
import ChatWidget from './ChatWidget'

const ITEMS: { key: PageKey; label: string; href: string; Icon: typeof Home }[] = [
  { key: 'home', label: 'Home', href: '/', Icon: Home },
  { key: 'payday', label: 'Payday', href: '/payday', Icon: CalendarCheck2 },
  { key: 'wealth', label: 'Wealth', href: '/wealth', Icon: TrendingUp },
  { key: 'history', label: 'History', href: '/history', Icon: History },
]

const PAGE_POS: Record<PageKey, number> = { home: 0, payday: 1, wealth: 2, history: 3 }

export default function BottomNav() {
  const pathname = usePathname()
  const router = useRouter()
  const [chatOpen, setChatOpen] = useState(false)

  const current: PageKey =
    pathname === '/' ? 'home'
      : pathname.startsWith('/payday') || pathname.startsWith('/dashboard') ? 'payday'
      : pathname.startsWith('/wealth') ? 'wealth'
      : pathname.startsWith('/history') || pathname.startsWith('/transactions') ? 'history'
      : 'home'

  const warm = (key: PageKey) => {
    if (key === current) return
    if (key === 'payday' || key === 'home') getJSON('/api/allocations').catch(() => {})
    if (key === 'wealth') { getJSON('/api/debts').catch(() => {}); getJSON('/api/networth').catch(() => {}) }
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
        <div className="nav-pill">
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
                <Icon size={20} strokeWidth={active ? 2.4 : 1.9} />
                <span className="nav-label">{it.label}</span>
              </button>
            )
          })}
        </div>
        <button className="nav-fab" aria-label="Ask AI" title="Ask AI" onClick={() => setChatOpen(true)}>
          <Sparkles size={21} />
        </button>
      </nav>
      {chatOpen && <ChatWidget onClose={() => setChatOpen(false)} />}
    </>
  )
}
