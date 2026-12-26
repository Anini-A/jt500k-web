'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ArrowLeft, Check, Clock, CreditCard, Download, LayoutGrid, List, PiggyBank, Plus, Search, Sparkles, TrendingUp, Wallet, X } from 'lucide-react'
import { nav, type PageKey } from '@/lib/nav'
import { getJSON } from '@/lib/fresh'
import { hapticSelect, hapticTap } from '@/lib/haptics'
import { useAllocateDock } from '@/lib/allocateDock'
import { usePageDockState, type PageDockSpec } from '@/lib/pageDock'
import ChatWidget from './ChatWidget'

const ITEMS: { key: PageKey; label: string; href: string; Icon: typeof List }[] = [
  { key: 'allocate', label: 'Allocate', href: '/', Icon: List },
  { key: 'balances', label: 'Balances', href: '/balances', Icon: Wallet },
  { key: 'history', label: 'History', href: '/history', Icon: Clock },
]

const PAGE_POS: Record<PageKey, number> = { allocate: 0, balances: 1, history: 2 }

// Shown for the instant between a route change and the new page registering its dock,
// so the dock never flashes a generic "← Allocate" mid-swipe. Same shape as the real one.
const noop = () => {}
const PLACEHOLDER_DOCK: Partial<Record<PageKey, PageDockSpec>> = {
  balances: {
    primary: { key: 'debt', label: 'Pay debt', Icon: CreditCard, onClick: noop },
    actions: [
      { key: 'reserves', label: 'Reserves', Icon: PiggyBank, onClick: noop },
      { key: 'investments', label: 'Investments', Icon: TrendingUp, onClick: noop },
    ],
  },
  history: {
    primary: { key: 'add', label: 'Add transaction', Icon: Plus, onClick: () => window.dispatchEvent(new CustomEvent('open-add-transaction')) },
    actions: [
      { key: 'import', label: 'Import', Icon: Download, onClick: () => window.dispatchEvent(new CustomEvent('open-add-import')) },
      { key: 'search', label: 'Search', Icon: Search, onClick: noop },
    ],
  },
}

// Standalone (home-screen) iOS apps have no system edge-swipe, so the edges are ours.
const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as any).standalone === true ||
    (window as any).Capacitor?.isNativePlatform?.() === true)

// Any open dialog/sheet owns touches: bottom sheets use .modal-backdrop, others mark data-overlay.
const overlayOpen = () => !!document.querySelector('.modal-backdrop, [data-overlay]')

export default function BottomNav() {
  const pathname = usePathname()
  const router = useRouter()
  const alloc = useAllocateDock()
  const dockState = usePageDockState()
  const isMain = !pathname.startsWith('/login') && !pathname.startsWith('/settings')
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

  const pageDock: PageDockSpec | null =
    current === 'settings' || current === 'allocate' || !isMain
      ? null
      : dockState.owner === current && dockState.spec
        ? dockState.spec
        : PLACEHOLDER_DOCK[current] ?? null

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

  // Horizontal swipe across main screens: Allocate <-> Balances <-> History.
  // The page follows the finger once the gesture locks horizontal, so a swipe is
  // never "lost": past the threshold it commits, short of it it springs back.
  const navPending = useRef(false)
  useEffect(() => { navPending.current = false }, [pathname])

  useEffect(() => {
    if (isLogin || current === 'settings' || chatOpen) return
    const curPage: PageKey = current
    const idx = PAGE_POS[curPage]
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const edge = isStandalone() ? 0 : 18
    type G = { x: number; y: number; t: number; axis: 'x' | 'y' | null; dx: number; lastX: number; lastT: number; vx: number; el: HTMLElement | null }
    let g: G | null = null
    let warmed = false

    // Only real horizontal scrollers (payday tabs when they overflow, wide tables)
    // and controls with their own swipe keep the gesture.
    const ownsHorizontal = (el: HTMLElement | null): boolean => {
      let cur: HTMLElement | null = el
      while (cur && cur !== document.body) {
        if (cur.classList.contains('month-pill') || cur.classList.contains('bottom-nav')) return true
        const ox = window.getComputedStyle(cur).overflowX
        if ((ox === 'auto' || ox === 'scroll') && cur.scrollWidth > cur.clientWidth + 2) return true
        cur = cur.parentElement
      }
      return false
    }

    const setDrag = (el: HTMLElement | null, dx: number, animate: boolean) => {
      if (!el || reduceMotion) return
      if (!animate) el.style.animation = 'none' // the slide-in keyframes would override the drag
      el.style.transition = animate ? 'transform .38s cubic-bezier(.34,1.56,.64,1), opacity .25s ease' : 'none'
      el.style.transform = dx ? `translateX(${dx}px)` : ''
      el.style.opacity = dx ? String(Math.max(0.55, 1 - Math.abs(dx) / 700)) : ''
    }
    const clearDrag = (el: HTMLElement | null) => {
      if (!el) return
      const done = () => { el.style.transition = ''; el.removeEventListener('transitionend', done) }
      el.addEventListener('transitionend', done)
      setDrag(el, 0, true)
    }

    const onStart = (e: TouchEvent) => {
      // A second finger mid-drag: put the page back before abandoning the gesture.
      if (g?.axis === 'x') clearDrag(g.el)
      g = null
      if (navPending.current || e.touches.length !== 1) return
      if (overlayOpen()) return
      const target = e.target as HTMLElement | null
      // A field only keeps the gesture while it's being edited (caret/selection drags).
      // Unfocused amount inputs sit on the right of every Allocate row; swipes start there.
      const field = target?.closest<HTMLElement>('input, textarea, select, [contenteditable="true"]')
      if (field && (field === document.activeElement || field.matches('select, input[type="range"]'))) return
      if (ownsHorizontal(target)) return
      const t = e.touches[0]
      if (t.clientX < edge || t.clientX > window.innerWidth - edge) return
      g = { x: t.clientX, y: t.clientY, t: e.timeStamp, axis: null, dx: 0, lastX: t.clientX, lastT: e.timeStamp, vx: 0, el: document.querySelector<HTMLElement>('.page-transition') }
    }

    // Prefetch neighbours once per page visit, and only when a real swipe starts.
    const warmNeighbours = () => {
      if (warmed) return
      warmed = true
      if (idx > 0) warm(ITEMS[idx - 1].key)
      if (idx < ITEMS.length - 1) warm(ITEMS[idx + 1].key)
    }

    const onMove = (e: TouchEvent) => {
      if (!g) return
      if (e.touches.length > 1) { if (g.axis === 'x') clearDrag(g.el); g = null; return }
      const t = e.touches[0]
      if (!t) return
      const dx = t.clientX - g.x
      const dy = t.clientY - g.y
      const ax = Math.abs(dx), ay = Math.abs(dy)
      if (!g.axis) {
        // Decide late enough that a thumb's initial up/down wobble doesn't misclassify it.
        if (ax < 14 && ay < 14) return
        g.axis = ax >= ay ? 'x' : 'y'
        if (g.axis === 'x') warmNeighbours()
      }
      if (g.axis === 'y') {
        // Rescue a swipe that started with a wobble but is now clearly sideways.
        if (ay < 48 && ax > 40 && ax > ay * 2) { g.axis = 'x'; warmNeighbours() }
        else { if (ay > 48) g = null; return }
      }
      if (e.cancelable) e.preventDefault() // horizontal: keep the page from scrolling vertically mid-swipe
      const dt = Math.max(1, e.timeStamp - g.lastT)
      g.vx = 0.7 * g.vx + 0.3 * ((t.clientX - g.lastX) / dt)
      g.lastX = t.clientX; g.lastT = e.timeStamp
      const blocked = (dx > 0 && idx === 0) || (dx < 0 && idx === ITEMS.length - 1)
      g.dx = dx
      setDrag(g.el, blocked ? dx * 0.18 : dx * 0.55, false)
    }

    const onEnd = () => {
      if (!g) return
      const s = g
      g = null
      if (s.axis !== 'x') return
      const dx = s.dx
      const avgV = Math.abs(dx) / Math.max(1, s.lastT - s.t)
      const flick = Math.abs(dx) > 24 && (avgV > 0.35 || (Math.abs(s.vx) > 0.35 && Math.sign(s.vx) === Math.sign(dx)))
      const commit = Math.abs(dx) > 64 || flick
      const target = dx < 0 ? ITEMS[idx + 1] : ITEMS[idx - 1]
      if (!commit || !target || overlayOpen()) { clearDrag(s.el); return }
      navPending.current = true
      if (s.el && !reduceMotion) {
        s.el.style.transition = 'transform .16s ease-out, opacity .16s ease-out'
        s.el.style.transform = `translateX(${dx < 0 ? -90 : 90}px)`
        s.el.style.opacity = '0'
      }
      go(target.key, target.href)
      // Safety: if the route change is slow or fails, never leave the page shifted.
      setTimeout(() => { navPending.current = false; if (s.el?.isConnected) clearDrag(s.el) }, 1200)
    }

    const onCancel = () => { if (g?.axis === 'x') clearDrag(g.el); g = null }

    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd, { passive: true })
    document.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onCancel)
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
