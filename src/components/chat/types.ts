export interface Msg {
  role: 'user' | 'assistant'
  content: string
  at?: number
  image?: string // data-URL thumbnail to show in the bubble
}

export interface Thread {
  id: string
  msgs: Msg[]
  updatedAt: number
}

export interface PendingAction {
  name: string
  args: any
  label: string
}

export const timeOf = (at?: number) =>
  at ? new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase() : ''

// strip markdown so speech reads naturally
export const plain = (t: string) =>
  t.replace(/\*\*/g, '').replace(/^#{1,6}\s+/gm, '').replace(/^\s*[*-]\s+/gm, '').replace(/`/g, '').trim()

// Shown on an empty chat — the questions worth not typing. Kept to what the context can
// answer from real figures rather than guess at.
export const SUGGESTIONS = [
  'Walk me through our Dec 31 payday',
  'When will we be debt-free?',
  'How much did we spend on Food in 2026?',
  'Log a December credit card expense',
  'How are we tracking toward $500K?',
]

export const GREETING: Msg = {
  role: 'assistant',
  content: "Hi! Ask me about your 2027 payday plan, debt-free timeline, past bills, or attach a credit card screenshot to log.",
}

export const STORE_KEY = 'jt-chats'
export const MAX_THREADS = 20

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

export const titleOf = (t: Thread) => {
  const firstUser = t.msgs.find((m) => m.role === 'user')?.content
  return (firstUser || 'New chat').replace(/\s+/g, ' ').trim().slice(0, 40) || 'New chat'
}

export const ago = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return 'just now'
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

// Reopen the last active conversation (fall back to the most recent one).
export function loadStore(): { threads: Thread[]; activeId: string } {
  const fresh: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }
  if (typeof window === 'undefined') return { threads: [fresh], activeId: fresh.id }
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null')
    if (s && Array.isArray(s.threads) && s.threads.length) {
      const active = s.threads.some((t: Thread) => t.id === s.activeId)
        ? s.activeId
        : [...s.threads].sort((a: Thread, b: Thread) => b.updatedAt - a.updatedAt)[0].id
      return { threads: s.threads, activeId: active }
    }
    // migrate an old single-thread store if present
    const old = JSON.parse(localStorage.getItem('jt-chat') || 'null')
    if (Array.isArray(old) && old.length) {
      const t: Thread = { id: uid(), msgs: old, updatedAt: Date.now() }
      return { threads: [fresh, t], activeId: fresh.id }
    }
  } catch { /* ignore */ }
  return { threads: [fresh], activeId: fresh.id }
}
