'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Clock, LayoutGrid, List, Sparkles, Wallet } from 'lucide-react'
import { nav, type PageKey } from '@/lib/nav'
import { getJSON } from '@/lib/fresh'
import { hapticSelect, hapticTap } from '@/lib/haptics'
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
  const [expanded, setExpanded] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const navRef = useRef<HTMLElement>(null)

  const isLogin = pathname.startsWith('/login')

  const current: PageKey =
    pathname.startsWith('/balances') || pathname.startsWith('/wealth') ? 'balances'
      : pathname.startsWith('/history') || pathname.startsWith('/transactions') ? 'history'
      : 'allocate'

  // Collapse back to the focused active-screen dock whenever the route changes.
  useEffect(() => {
    setExpanded(false)
  }, [pathname])

  // Single global host for open-ai-chat events across mobile & desktop.
  useEffect(() => {
    const onOpenChat = () => {
      setExpanded(false)
      setChatOpen(true)
    }
    window.addEventListener('open-ai-chat', onOpenChat)
    return () => window.removeEventListener('open-ai-chat', onOpenChat)
  }, [])

  // Collapse expanded dock on outside tap, Escape key, or meaningful scroll.
  useEffect(() => {
    if (!expanded) return
    const startY = window.scrollY
    const onPointerDown = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setExpanded(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > 20) setExpanded(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll)
    }
  }, [expanded])

  if (isLogin) return null

  const warm = (key: PageKey) => {
    if (key === current) return
    if (key === 'allocate') getJSON('/api/allocations').catch(() => {})
    if (key === 'balances') {
      getJSON('/api/debts').catch(() => {})
      getJSON('/api/sinking-funds').catch(() => {})
    }
    if (key === 'history') getJSON('/api/data').catch(() => {})
  }

  const warmAll = () => {
    for (const it of ITEMS) warm(it.key)
  }

  const go = (key: PageKey, href: string) => {
    if (key === current) {
      hapticTap()
      setExpanded(false)
      return
    }
    hapticSelect()
    setExpanded(false)
    nav.dir = PAGE_POS[key] > PAGE_POS[current] ? 1 : -1
    router.push(href)
  }

  const activeItem = ITEMS.find((it) => it.key === current) ?? ITEMS[0]
  const ActiveIcon = activeItem.Icon

  return (
    <>
      <nav
        ref={navRef}
        className={`bottom-nav${expanded ? ' is-expanded' : ' is-compact'}`}
        aria-label="Sections"
      >
        {!expanded ? (
          <div className="nav-pill is-compact" onTouchStart={warmAll} onMouseEnter={warmAll}>
            <button
              type="button"
              className="nav-focus-chip"
              onClick={() => { hapticSelect(); setExpanded(true) }}
              aria-expanded={false}
              aria-label={`${activeItem.label} — tap to switch sections`}
            >
              <ActiveIcon size={18} strokeWidth={2.3} />
              <span>{activeItem.label}</span>
            </button>
            <button
              type="button"
              className="nav-expand-btn"
              onClick={() => { hapticSelect(); setExpanded(true) }}
              aria-label="Show all sections"
              title="Show all sections"
            >
              <LayoutGrid size={17} strokeWidth={2} />
            </button>
          </div>
        ) : (
          <div className="nav-pill is-expanded" style={{ ['--i' as string]: PAGE_POS[current] }}>
            <span className="nav-indicator" aria-hidden="true" />
            {ITEMS.map((it) => {
              const Icon = it.Icon
              const active = it.key === current
              return (
                <button
                  key={it.key}
                  type="button"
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
        )}

        <button
          type="button"
          className="nav-fab"
          aria-label="Ask AI"
          title="Ask AI"
          onClick={() => { setExpanded(false); setChatOpen(true) }}
        >
          <Sparkles size={18} />
          <span className="nav-fab-label">Ask</span>
        </button>
      </nav>
      {chatOpen && <ChatWidget onClose={() => setChatOpen(false)} />}
    </>
  )
}
