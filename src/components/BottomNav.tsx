'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ArrowLeft, Check, Clock, LayoutGrid, List, Sparkles, Wallet, X } from 'lucide-react'
import { nav, type PageKey } from '@/lib/nav'
import { getJSON } from '@/lib/fresh'
import { hapticSelect, hapticTap } from '@/lib/haptics'
import { useAllocateDock } from '@/lib/allocateDock'
import { usePageDockState } from '@/lib/pageDock'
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
  const pageDock = usePageDockState()
  const [compact, setCompact] = useState(false)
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

  // Shrink the dock while scrolling down, restore on scroll up / near the top.
  useEffect(() => {
    let lastY = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      const d = y - lastY
      if (y < 80) setCompact(false)
      else if (d > 8) setCompact(true)
      else if (d < -8) setCompact(false)
      if (Math.abs(d) > 8) lastY = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => { setCompact(false) }, [pathname])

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

  // Horizontal swipe across main screens: Allocate <-> Balances <-> History
  useEffect(() => {
    if (isLogin || current === 'settings' || chatOpen) return
    const curPage: PageKey = current
    let start: { x: number; y: number; t: number } | null = null

    const isHorizontallyScrollable = (el: HTMLElement | null): boolean => {
      let cur: HTMLElement | null = el
      while (cur && cur !== document.body) {
        if (
          cur.classList.contains('chip-scroll') ||
          cur.classList.contains('liquid-seg') ||
          cur.classList.contains('month-pill') ||
          cur.classList.contains('bottom-nav')
        ) {
          return true
        }
        const style = window.getComputedStyle(cur)
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && cur.scrollWidth > cur.clientWidth + 2) {
          return true
        }
        cur = cur.parentElement
      }
      return false
    }

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { start = null; return }
      if (document.querySelector('.modal-backdrop')) { start = null; return }
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) { start = null; return }
      if (isHorizontallyScrollable(target)) { start = null; return }
      const touch = e.touches[0]
      if (touch.clientX < 20 || touch.clientX > window.innerWidth - 20) { start = null; return }
      start = { x: touch.clientX, y: touch.clientY, t: e.timeStamp }
      const idx = PAGE_POS[curPage]
      if (idx > 0) warm(ITEMS[idx - 1].key)
      if (idx < ITEMS.length - 1) warm(ITEMS[idx + 1].key)
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (!start) return
      const s = start
      start = null
      if (document.querySelector('.modal-backdrop')) return
      const touch = e.changedTouches[0]
      if (!touch) return
      const dx = touch.clientX - s.x
      const dy = touch.clientY - s.y
      const dt = Math.max(1, e.timeStamp - s.t)
      const vx = Math.abs(dx) / dt
      const passedDist = Math.abs(dx) >= 50 || (Math.abs(dx) >= 30 && vx >= 0.4)
      if (!passedDist || Math.abs(dx) < Math.abs(dy) * 1.2) return

      const idx = PAGE_POS[curPage]
      if (dx < 0 && idx < ITEMS.length - 1) {
        const next = ITEMS[idx + 1]
        go(next.key, next.href)
      } else if (dx > 0 && idx > 0) {
        const prev = ITEMS[idx - 1]
        go(prev.key, prev.href)
      }
    }

    const onTouchCancel = () => { start = null }

    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true })
    document.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [isLogin, isSettings, chatOpen, current]) // eslint-disable-line react-hooks/exhaustive-deps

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
      <nav ref={navRef} className={`bottom-nav${compact && !menuOpen ? ' is-compact' : ''}`} aria-label="Actions and navigation">
        {current !== 'allocate' && pageDock?.chip && (
          <button
            type="button"
            className={`dock-chip${pageDock.chip.tone === 'info' ? ' is-info' : ''}`}
            onClick={() => { hapticSelect(); pageDock.chip?.onClick() }}
          >
            {pageDock.chip.label}
          </button>
        )}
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
          ) : pageDock ? (
            <>
              <button
                type="button"
                className={`dock-action is-primary${pageDock.primary.attention ? ' has-attention' : ''}`}
                disabled={pageDock.primary.disabled || pageDock.primary.busy}
                onClick={() => { setMenuOpen(false); hapticTap(); pageDock.primary.onClick() }}
              >
                {pageDock.primary.Icon && <pageDock.primary.Icon size={16} strokeWidth={2.4} />}
                <span>{pageDock.primary.busy ? 'Working…' : pageDock.primary.label}</span>
              </button>
              {(pageDock.actions ?? []).slice(0, 2).map((a) => (
                <button
                  key={a.key}
                  type="button"
                  className="dock-icon-btn"
                  aria-label={a.label}
                  title={a.label}
                  disabled={a.disabled}
                  onClick={() => { setMenuOpen(false); hapticTap(); a.onClick() }}
                >
                  {a.Icon && <a.Icon size={18} strokeWidth={2.1} />}
                </button>
              ))}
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
