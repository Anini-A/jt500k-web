'use client'
import { useEffect } from 'react'

/**
 * Tilt-driven reflections for the Liquid Glass controls.
 * Publishes --gx / --gy (each -1..1) on <html>; globals.css moves the specular
 * highlight and edge rim with them. Opt-in (iOS needs a permission tap), stored
 * in localStorage 'jt_tilt'. No-ops under prefers-reduced-motion.
 */
export const TILT_KEY = 'jt_tilt'
export const TILT_EVENT = 'glass-tilt-change'

export async function enableTilt(): Promise<boolean> {
  const D = (typeof window !== 'undefined' ? (window as any).DeviceOrientationEvent : undefined)
  if (!D) return false
  if (typeof D.requestPermission === 'function') {
    try { if ((await D.requestPermission()) !== 'granted') return false } catch { return false }
  }
  localStorage.setItem(TILT_KEY, '1')
  window.dispatchEvent(new Event(TILT_EVENT))
  return true
}
export function disableTilt() {
  localStorage.removeItem(TILT_KEY)
  window.dispatchEvent(new Event(TILT_EVENT))
}

export default function GlassTilt() {
  useEffect(() => {
    const root = document.documentElement
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let stop: (() => void) | null = null

    const start = () => {
      let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0, last = 0
      let base: number | null = null
      const onOri = (e: DeviceOrientationEvent) => {
        if (e.gamma == null || e.beta == null) return
        // Hold-angle baseline: first reading is "neutral" so any natural grip works.
        if (base == null) base = e.beta
        tx = Math.max(-1, Math.min(1, e.gamma / 30))
        ty = Math.max(-1, Math.min(1, (e.beta - base) / 30))
        if (!raf) raf = requestAnimationFrame(tick)
      }
      const tick = (t: number) => {
        raf = 0
        if (t - last < 33) { raf = requestAnimationFrame(tick); return } // ~30fps cap
        last = t
        cx += (tx - cx) * 0.18
        cy += (ty - cy) * 0.18
        root.style.setProperty('--gx', cx.toFixed(2))
        root.style.setProperty('--gy', cy.toFixed(2))
        if (Math.abs(tx - cx) > 0.01 || Math.abs(ty - cy) > 0.01) raf = requestAnimationFrame(tick)
      }
      window.addEventListener('deviceorientation', onOri)
      return () => {
        window.removeEventListener('deviceorientation', onOri)
        if (raf) cancelAnimationFrame(raf)
        root.style.removeProperty('--gx'); root.style.removeProperty('--gy')
      }
    }

    const sync = () => {
      stop?.(); stop = null
      if (localStorage.getItem(TILT_KEY) === '1') stop = start()
    }
    sync()
    window.addEventListener(TILT_EVENT, sync)
    return () => { window.removeEventListener(TILT_EVENT, sync); stop?.() }
  }, [])
  return null
}
