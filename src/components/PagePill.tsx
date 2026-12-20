'use client'

import { useRouter } from 'next/navigation'
import { nav, PAGES, type PageKey } from '@/lib/nav'
import { hapticSelect } from '@/lib/haptics'

// Top-center floating liquid-glass switcher (desktop).
export default function PagePill({ current }: { current: PageKey }) {
  const router = useRouter()
  const idx = PAGES.findIndex((p) => p.key === current)

  const go = (next: number) => {
    if (next < 0 || next >= PAGES.length || next === idx) return
    hapticSelect()
    nav.dir = next > idx ? 1 : -1
    router.push(PAGES[next].href)
  }

  return (
    <div className="page-pill">
      <div className="page-segs">
        {PAGES.map((p, i) => (
          <button
            key={p.key}
            className={`page-seg ${i === idx ? 'active' : ''}`}
            onClick={() => go(i)}
            aria-current={i === idx ? 'page' : undefined}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="page-compact">
        <button className="page-edge" onClick={() => go(idx - 1)} disabled={idx === 0} aria-label="Previous section" />
        <span className="page-current" aria-live="polite">{PAGES[idx]?.mobileLabel ?? 'Home'}</span>
        <button className="page-edge" onClick={() => go(idx + 1)} disabled={idx === PAGES.length - 1} aria-label="Next section" />
      </div>
    </div>
  )
}
