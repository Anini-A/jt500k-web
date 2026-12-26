'use client'

import { useEffect } from 'react'

// Drag-to-dismiss for every bottom sheet (.modal-card on phones), like a native iOS sheet.
// One delegated listener instead of wiring each modal: a drag that starts in the top strip
// of a sheet (grab handle + title row) pulls it down; release past a distance or with a
// flick and it slides away by "clicking" its backdrop, which is how every sheet already
// closes. Anywhere else (lists, inputs, buttons) scrolls and taps exactly as before.
// The full-screen assistant (.gemini-sheet) has its own Done button and is excluded.
const GRAB_ZONE = 72      // px from the sheet's top edge that can start a drag
const DISMISS_DIST = 110  // px dragged down to dismiss
const DISMISS_VELOCITY = 0.6 // px/ms flick

export default function SheetGestures() {
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 640px)')
    let card: HTMLElement | null = null
    let backdrop: HTMLElement | null = null
    let startY = 0
    let lastY = 0
    let lastT = 0
    let velocity = 0
    let dragging = false

    const onStart = (e: TouchEvent) => {
      if (!phone.matches || e.touches.length !== 1) return
      const target = e.target as Element | null
      const c = target?.closest('.modal-card') as HTMLElement | null
      if (!c || c.classList.contains('gemini-sheet')) return
      const y = e.touches[0].clientY
      if (y - c.getBoundingClientRect().top > GRAB_ZONE) return
      if (target?.closest('input, textarea, select')) return
      card = c
      backdrop = c.parentElement
      startY = lastY = y
      lastT = e.timeStamp
      velocity = 0
      dragging = false
    }

    const onMove = (e: TouchEvent) => {
      if (!card) return
      const y = e.touches[0].clientY
      const dy = y - startY
      if (!dragging) {
        if (dy < -8) { card = null; return }        // swiping up: not ours
        if (dy < 8) return
        dragging = true
        card.style.transition = 'none'
        card.style.animation = 'none'
      }
      e.preventDefault()
      const dt = Math.max(1, e.timeStamp - lastT)
      velocity = (y - lastY) / dt
      lastY = y
      lastT = e.timeStamp
      card.style.transform = `translateY(${Math.max(0, dy)}px)`
      // Fade only the dimming colour: fading the element itself would fade the sheet (its child) too.
      if (backdrop) backdrop.style.backgroundColor = `rgba(10, 10, 10, ${(0.45 * Math.max(0.2, 1 - dy / 480)).toFixed(3)})`
    }

    const onEnd = () => {
      if (!card) return
      const c = card
      const b = backdrop
      card = null
      if (!dragging) return
      dragging = false
      const dy = lastY - startY
      if (dy > DISMISS_DIST || velocity > DISMISS_VELOCITY) {
        c.style.transition = 'transform 0.22s cubic-bezier(0.4, 0, 1, 1)'
        c.style.transform = 'translateY(105%)'
        if (b) { b.style.transition = 'background-color 0.2s ease'; b.style.backgroundColor = 'rgba(10, 10, 10, 0)' }
        window.setTimeout(() => {
          b?.click()   // closes through the sheet's own handler
          // Safety net: if this sheet wasn't closeable by a backdrop click, spring it back.
          window.setTimeout(() => {
            if (c.isConnected) {
              c.style.transition = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)'
              c.style.transform = ''
              if (b) b.style.backgroundColor = ''
            }
          }, 300)
        }, 200)
      } else {
        c.style.transition = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)'
        c.style.transform = ''
        if (b) b.style.backgroundColor = ''
      }
    }

    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd, { passive: true })
    document.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
    }
  }, [])

  return null
}
