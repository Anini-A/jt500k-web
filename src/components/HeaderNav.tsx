'use client'

import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Eye, EyeOff, Settings, Sparkles } from 'lucide-react'
import { useLockScroll } from '@/lib/lockScroll'
import { usePrivacy } from '@/lib/privacy'
import { hapticTap } from '@/lib/haptics'
import IconPill from './IconPill'
import SettingsPanel from './SettingsPanel'
import ChatWidget from './ChatWidget'
import type { PageKey } from '@/lib/nav'

export default function HeaderNav({ current }: { current: PageKey | 'settings' }) {
  const { hidden, toggle } = usePrivacy()
  const [settingsOpen, setSettingsOpen] = useState(false)
  useLockScroll(settingsOpen)
  const [chatOpen, setChatOpen] = useState(false)

  // Allow History & AI card or Home shortcuts to open Ask AI cleanly
  useEffect(() => {
    const onOpenChat = () => setChatOpen(true)
    window.addEventListener('open-ai-chat', onOpenChat)
    return () => window.removeEventListener('open-ai-chat', onOpenChat)
  }, [])

  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'nowrap', justifyContent: 'flex-end', alignItems: 'center' }}>
      <span className="ask-ai-desktop">
        <IconPill icon={<Sparkles />} label="Ask AI" accent onClick={() => setChatOpen(true)} />
      </span>
      <IconPill
        icon={hidden ? <EyeOff /> : <Eye />}
        label={hidden ? 'Reveal balances' : 'Hide balances'}
        onClick={() => { hapticTap(); toggle() }}
      />
      {current !== 'settings' && (
        <IconPill icon={<Settings />} label="Settings" onClick={() => setSettingsOpen(true)} />
      )}
      {chatOpen && <ChatWidget onClose={() => setChatOpen(false)} />}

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
