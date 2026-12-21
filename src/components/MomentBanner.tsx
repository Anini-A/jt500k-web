'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Sparkles } from 'lucide-react'
import type { MomentPayload } from '@/lib/moments'

export default function MomentBanner() {
  const [moment, setMoment] = useState<MomentPayload | null>(null)
  const [leaving, setLeaving] = useState(false)
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimers = () => {
    if (fadeTimer.current) { clearTimeout(fadeTimer.current); fadeTimer.current = null }
    if (clearTimer.current) { clearTimeout(clearTimer.current); clearTimer.current = null }
  }

  const dismiss = () => {
    clearTimers()
    setLeaving(true)
    clearTimer.current = setTimeout(() => {
      setMoment(null)
      setLeaving(false)
    }, 350)
  }

  useEffect(() => {
    const onMoment = (e: Event) => {
      const payload = (e as CustomEvent<MomentPayload>).detail
      if (!payload) return
      clearTimers()
      setLeaving(false)
      setMoment(payload)

      const totalMs = payload.durationMs ?? (payload.kind === 'celebrate' ? 7500 : 4200)
      const fadeMs = 650
      const waitBeforeFade = Math.max(800, totalMs - fadeMs)

      fadeTimer.current = setTimeout(() => {
        setLeaving(true)
      }, waitBeforeFade)

      clearTimer.current = setTimeout(() => {
        setMoment(null)
        setLeaving(false)
      }, waitBeforeFade + fadeMs)
    }

    window.addEventListener('vision-moment', onMoment)
    return () => {
      window.removeEventListener('vision-moment', onMoment)
      clearTimers()
    }
  }, [])

  if (!moment) return null

  const isCelebrate = moment.kind === 'celebrate'

  return (
    <div className="vision-moment-wrap" aria-live="polite" aria-atomic="true">
      <div
        role="status"
        onClick={dismiss}
        className={`vision-moment${isCelebrate ? ' vision-moment--celebrate' : ''}${leaving ? ' vision-moment--leaving' : ''}`}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <div className={`vision-moment-icon${isCelebrate ? ' is-celebrate' : ''}`}>
            {isCelebrate ? <Sparkles size={16} strokeWidth={2.2} /> : <Check size={15} strokeWidth={2.8} />}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 'var(--fs-base)', fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--text-primary)' }}>
              {moment.title}
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', marginTop: 2, lineHeight: 1.4 }}>
              {moment.body}
            </div>
          </div>
        </div>
        {isCelebrate && moment.suggestion && (
          <div className="vision-row" style={{ marginTop: 10, padding: '10px 12px', fontSize: 'var(--fs-xs)', color: 'var(--text-primary)', lineHeight: 1.4 }}>
            {moment.suggestion}
          </div>
        )}
      </div>
    </div>
  )
}
