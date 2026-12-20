'use client'

import React, { useEffect, useRef } from 'react'

// Smooth flowing waveform for voice mode — rests calm (Tap to talk), swells to the
// live mic level while Listening, ripples while Thinking, pulses while Speaking.
export function VoiceWave({ mode, levelRef, onClick }: {
  mode: 'idle' | 'listening' | 'thinking' | 'speaking'
  levelRef: React.MutableRefObject<number>
  onClick: () => void
}) {
  const cvRef = useRef<HTMLCanvasElement>(null)
  const modeRef = useRef(mode)
  useEffect(() => { modeRef.current = mode }, [mode])

  useEffect(() => {
    const cv = cvRef.current; if (!cv) return
    const ctx = cv.getContext('2d'); if (!ctx) return
    const CFG: Record<string, { amp: number; speed: number; freq: number; col: string }> = {
      idle: { amp: 0.10, speed: 0.42, freq: 1.3, col: '--accent' },
      listening: { amp: 0.40, speed: 0.9, freq: 2.0, col: '--expense' },
      thinking: { amp: 0.22, speed: 1.35, freq: 2.4, col: '--accent' },
      speaking: { amp: 0.34, speed: 1.05, freq: 1.7, col: '--income' },
    }
    const css = (v: string) => (getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#2a78d6')
    const cur = { amp: 0.10, speed: 0.42, freq: 1.3, level: 0 }
    let raf = 0, t = 0, reduce = false
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { /* ignore */ }
    const draw = () => {
      t += 0.016
      const m = modeRef.current
      const c = CFG[m] || CFG.idle
      let ampTarget = c.amp
      if (m === 'listening') {
        cur.level += (Math.min(1, levelRef.current) - cur.level) * 0.25 // smooth the mic level
        ampTarget = 0.12 + cur.level * 0.6
      } else if (m === 'speaking') {
        // a speech-like envelope so the wave "talks" while the answer is read
        ampTarget = 0.16 + Math.abs(Math.sin(t * 3.1)) * 0.26 + (Math.sin(t * 1.7) + 1) * 0.05
      }
      // ease params so state changes glide instead of snapping
      cur.amp += (ampTarget - cur.amp) * 0.09
      cur.speed += (c.speed - cur.speed) * 0.05
      cur.freq += (c.freq - cur.freq) * 0.05
      const W = cv.width, H = cv.height, mid = H / 2, base = cur.amp * H * 0.42
      const color = css(c.col)
      ctx.clearRect(0, 0, W, H)
      const pts: [number, number][] = []
      for (let x = 0; x <= W; x += 6) {
        const p = x / W, taper = Math.sin(p * Math.PI)
        const y = mid + taper * base * (Math.sin(p * Math.PI * cur.freq * 2 + t * cur.speed * 3) + 0.5 * Math.sin(p * Math.PI * cur.freq * 4 - t * cur.speed * 2))
        pts.push([x, y])
      }
      // soft fill
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, color + '55'); g.addColorStop(1, color + '00')
      ctx.beginPath(); ctx.moveTo(0, mid); pts.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.lineTo(W, mid); ctx.closePath()
      ctx.globalAlpha = 0.5; ctx.fillStyle = g; ctx.fill(); ctx.globalAlpha = 1
      // main stroke
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = color
      ctx.shadowColor = color; ctx.shadowBlur = 14; ctx.stroke(); ctx.shadowBlur = 0
      // faint mirror
      ctx.beginPath(); pts.forEach(([x, y], i) => { const yy = mid - (y - mid); i ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy) })
      ctx.lineWidth = 2; ctx.strokeStyle = color + '44'; ctx.stroke()
      if (!reduce) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [levelRef])

  return (
    <button type="button" className="voice-wave" aria-label="Tap to talk" onClick={onClick}>
      <canvas ref={cvRef} width={600} height={240} />
    </button>
  )
}
