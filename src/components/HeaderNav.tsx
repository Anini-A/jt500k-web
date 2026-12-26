'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { BarChart3, Settings } from 'lucide-react'
import { useLockScroll } from '@/lib/lockScroll'
import { hapticTap } from '@/lib/haptics'
import IconPill from './IconPill'
import SettingsPanel from './SettingsPanel'
import type { PageKey } from '@/lib/nav'

export default function HeaderNav({ current }: { current: PageKey | 'settings' }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  useLockScroll(settingsOpen)
  // Settings → "2027 Plan" hands off to Allocate's plan sheet; get out of the way.
  useEffect(() => {
    const close = () => setSettingsOpen(false)
    window.addEventListener('open-plan-sheet', close)
    return () => window.removeEventListener('open-plan-sheet', close)
  }, [])

  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', justifyContent: 'flex-end', alignItems: 'center' }}>
      {current === 'history' && (
        <IconPill
          icon={<BarChart3 />}
          label="Full year summary"
          onClick={() => { hapticTap(); window.dispatchEvent(new CustomEvent('open-year-summary')) }}
        />
      )}
      {current !== 'settings' && (
        <IconPill icon={<Settings />} label="Settings" onClick={() => setSettingsOpen(true)} />
      )}

      {settingsOpen && createPortal(
        <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="modal-card modal-tall glass" style={{ width: 'min(620px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                Settings
              </h2>
              <button className="modal-x" aria-label="Close" onClick={() => setSettingsOpen(false)}>Done</button>
            </div>
            <div className="modal-scroll-body">
              <SettingsPanel />
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
