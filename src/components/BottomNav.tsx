'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ArrowLeft, Check, Clock, LayoutGrid, List, Sparkles, Wallet, X } from 'lucide-react'
import { nav, type PageKey } from '@/lib/nav'
import { getJSON } from '@/lib/fresh'
import { hapticSelect, hapticTap } from '@/lib/haptics'
import { useAllocateDock } from '@/lib/allocateDock'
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
  const alloc = useAllocateDock()
  const [menuOpen, setMenuOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const navRef = useRef<HTMLElement>(null)

  const isLogin = pathname.startsWith('/login')
  const isSettings = pathname.startsWith('/settings')

  const current: PageKey | 'settings' =
    isSettings ? 'settings'
      : pathname.startsWith('/balances') || pathname.startsWith('/wealth') ? 'balances'
      : pathname.startsWith('/history') || pathname.startsWith('/transactions') ? 'history'
      : 'allocate'

  // Close vertical menu whenever the route changes.
  useEffect(() => {
    setMenuOpen(false)
  }, [pathname])

  // Single global host for open-ai-chat events across mobile & desktop.
  useEffect(() => {
    const onOpenChat = () => {
      setMenuOpen(false)
      setChatOpen(true)
    }
    window.addEventListener('open-ai-chat', onOpenChat)
    return () => window.removeEventListener('open-ai-chat', onOpenChat)
  }, [])

  // Close vertical menu on outside tap, Escape key, or meaningful scroll.
  useEffect(() => {
    if (!menuOpen) return
    const startY = window.scrollY
    const onPointerDown = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > 20) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll)
    }
  }, [menuOpen])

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
    setMenuOpen(false)
    if (key === current) {
      hapticTap()
      return
    }
    hapticSelect()
    const fromPos = current === 'settings' ? 2 : PAGE_POS[current]
    nav.dir = PAGE_POS[key] > fromPos ? 1 : -1
    router.push(href)
  }

  const menuDestinations = ITEMS.filter((it) => it.key !== current)
  const partialCount = alloc.checkedCount > 0 && !alloc.allChecked
  const allocateLabel = alloc.busy
    ? 'Saving…'
    : partialCount
      ? `Allocated · ${alloc.checkedCount}/${alloc.totalCount}`
      : 'Allocated'

  return (
    <>
      <nav ref={navRef} className="bottom-nav" aria-label="Actions and navigation">
        <div className="dock-inner">
          {current === 'allocate' ? (
            <>
              {alloc.isFundedLocked ? (
                <button
                  type="button"
                  className="dock-action is-settled"
                  disabled
                  aria-label="Payday allocated"
                >
                  <Check size={16} strokeWidth={2.8} />
                  <span>Allocated</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="dock-action is-primary"
                  disabled={!alloc.ready || alloc.busy}
                  onClick={() => { setMenuOpen(false); alloc.onAllocate?.() }}
                >
                  <Check size={16} strokeWidth={2.6} />
                  <span>{allocateLabel}</span>
                </button>
              )}

              {alloc.editingFunded && alloc.onCancelEdit && (
                <button
                  type="button"
                  className="dock-cancel-btn"
                  onClick={() => { hapticTap(); alloc.onCancelEdit?.() }}
                >
                  Cancel
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              className="dock-action is-nav"
              onTouchStart={() => warm('allocate')}
              onMouseDown={() => warm('allocate')}
              onClick={() => go('allocate', '/')}
            >
              <ArrowLeft size={16} strokeWidth={2.2} />
              <span>Allocate</span>
            </button>
          )}

          <div className="dock-menu-wrap">
            {menuOpen && (
              <div className="dock-vmenu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="dock-vmenu-item is-ask"
                  onClick={() => {
                    hapticSelect()
                    setMenuOpen(false)
                    setChatOpen(true)
                  }}
                >
                  <Sparkles size={17} strokeWidth={2.2} />
                  <span>Ask</span>
                </button>
                <div className="dock-vmenu-sep" aria-hidden="true" />
                {menuDestinations.map((it) => {
                  const Icon = it.Icon
                  return (
                    <button
                      key={it.key}
                      type="button"
                      role="menuitem"
                      className="dock-vmenu-item"
                      onTouchStart={() => warm(it.key)}
                      onMouseDown={() => warm(it.key)}
                      onClick={() => go(it.key, it.href)}
                    >
                      <Icon size={17} strokeWidth={2.1} />
                      <span>{it.label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            <button
              type="button"
              className={`dock-menu-btn${menuOpen ? ' is-open' : ''}`}
              onTouchStart={warmAll}
              onMouseEnter={warmAll}
              onClick={() => { hapticSelect(); setMenuOpen((v) => !v) }}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              title="Ask, Balances, History"
            >
              {menuOpen ? <X size={18} strokeWidth={2.2} /> : <LayoutGrid size={18} strokeWidth={2.1} />}
            </button>
          </div>
        </div>
      </nav>
      {chatOpen && <ChatWidget onClose={() => setChatOpen(false)} />}
    </>
  )
}
