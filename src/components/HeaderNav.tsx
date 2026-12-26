'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Eye, EyeOff, Settings, SlidersHorizontal } from 'lucide-react'
import { useLockScroll } from '@/lib/lockScroll'
import { usePrivacy } from '@/lib/privacy'
import { hapticTap } from '@/lib/haptics'
import IconPill from './IconPill'
import SettingsPanel from './SettingsPanel'
import type { PageKey } from '@/lib/nav'

export default function HeaderNav({
  current,
  onEditPlan,
  editPlanDisabled,
}: {
  current: PageKey | 'settings'
  onEditPlan?: () => void
  editPlanDisabled?: boolean
}) {
  const { hidden, toggle } = usePrivacy()
  const [settingsOpen, setSettingsOpen] = useState(false)
  useLockScroll(settingsOpen)

  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', justifyContent: 'flex-end', alignItems: 'center' }}>
      {onEditPlan && (
        <button
          type="button"
          className="header-plan-btn"
          disabled={editPlanDisabled}
          onClick={onEditPlan}
          aria-label="Edit Plan"
          title="Edit 2027 Plan"
        >
          <SlidersHorizontal size={15} strokeWidth={2.2} />
          <span className="plan-short">Plan</span>
          <span className="plan-long">Edit Plan</span>
        </button>
      )}
      {current !== 'allocate' && (
        <IconPill
          icon={hidden ? <EyeOff /> : <Eye />}
          label={hidden ? 'Reveal balances' : 'Hide balances'}
          onClick={() => { hapticTap(); toggle() }}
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
