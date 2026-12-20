'use client'

import { useState, useEffect } from 'react'
import { useLockScroll } from '@/lib/lockScroll'
import { createPortal } from 'react-dom'
import { Settings, Sparkles } from 'lucide-react'
import IconPill from './IconPill'
import SettingsPanel from './SettingsPanel'
import ChatWidget from './ChatWidget'
import type { PageKey } from '@/lib/nav'

export default function HeaderNav({ current }: { current: PageKey | 'settings' }) {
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
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
      <span className="ask-ai-desktop">
        <IconPill icon={<Sparkles />} label="Ask AI" accent onClick={() => setChatOpen(true)} />
      </span>
      {current !== 'settings' && (
        <IconPill icon={<Settings />} label="Settings" onClick={() => setSettingsOpen(true)} />
      )}
      {chatOpen && <ChatWidget onClose={() => setChatOpen(false)} />}

      {settingsOpen && createPortal(
        <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="modal-card glass" style={{ width: 'min(760px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Settings size={18} /> Settings
              </h2>
              <button className="modal-x" aria-label="Close" onClick={() => setSettingsOpen(false)}>✕</button>
            </div>
            <SettingsPanel />
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
