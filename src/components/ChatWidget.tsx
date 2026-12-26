'use client'

import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUp,
  Check,
  Copy,
  History,
  ImagePlus,
  Pencil,
  RotateCcw,
  Sparkles,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react'
import { today } from '@/lib/date'
import { useConfirm } from './Feedback'
import { useLockScroll } from '@/lib/lockScroll'
import { hapticSuccess, hapticTap } from '@/lib/haptics'
import {
  GREETING, MAX_THREADS, STORE_KEY, SUGGESTIONS,
  ago, loadStore, timeOf, titleOf, uid,
  type Msg, type PendingAction, type Thread,
} from './chat/types'
import { Markdown } from './chat/Markdown'
import { runChatAction } from './chat/actions'

// Unified Gemini-style spatial glass Assistant with native iOS keyboard ergonomics.
// On mobile (<= 640px) the view renders full-screen edge-to-edge on --page-plane
// and tracks window.visualViewport directly so the frosted composer rides flush
// above the native iPhone keyboard with zero gap, bounce, or document drift.
export default function ChatWidget({
  onClose,
  initialPrompt,
  initialInput,
}: {
  onClose: () => void
  initialPrompt?: string
  initialInput?: string
}) {
  const { confirm, confirmNode } = useConfirm()
  useLockScroll(true)

  const [{ threads, activeId }, setStore] = useState(loadStore)
  const [input, setInput] = useState(initialInput ?? '')
  const [isKbOpen, setIsKbOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingAction[] | null>(null)
  const [recentOpen, setRecentOpen] = useState(false)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [attached, setAttached] = useState<{ url: string; b64: string; mime: string } | null>(null)

  const sheetRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const sendRef = useRef<(t: string) => void>(() => {})
  const dockTouchYRef = useRef<number | null>(null)

  const closeAll = useCallback(() => {
    taRef.current?.blur()
    onClose()
  }, [onClose])

  // Frame-accurate visualViewport sync for zero-gap native iPhone keyboard docking.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport
    // Keyboard detection against the tallest viewport seen, not window.innerHeight:
    // newer iOS shrinks innerHeight together with the visual viewport when the
    // keyboard opens, which made "innerHeight - vv.height" read as closed and left
    // the composer under the keyboard.
    let baseline = Math.max(window.innerHeight, vv?.height ?? 0)
    const sync = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0)
      const el = sheetRef.current
      if (!vv) return
      const top = Math.max(0, Math.round(vv.offsetTop))
      const h = Math.round(vv.height)
      const focused = document.activeElement === taRef.current
      const open = baseline - vv.height > 110 || (focused && window.innerHeight - vv.height > 110)
      if (!open) baseline = Math.max(baseline, vv.height, window.innerHeight)
      if (el) {
        // Only pin to the visual viewport while the keyboard is up; when closed
        // the sheet uses 100dvh so the dock isn't lifted by a double bottom inset.
        if (open) {
          el.style.setProperty('--vv-top', `${top}px`)
          el.style.setProperty('--vv-h', `${h}px`)
        } else {
          el.style.removeProperty('--vv-top')
          el.style.removeProperty('--vv-h')
        }
      }
      setIsKbOpen((prev) => (prev === open ? prev : open))
    }
    // The keyboard animates in; iOS doesn't always fire a final resize, so re-check.
    const timers: number[] = []
    const resyncSoon = () => { for (const ms of [60, 250, 500, 800]) timers.push(window.setTimeout(sync, ms)) }
    const onOrient = () => { baseline = 0; setTimeout(() => { baseline = Math.max(window.innerHeight, vv?.height ?? 0); sync() }, 400) }
    sync()
    vv?.addEventListener('resize', sync)
    vv?.addEventListener('scroll', sync)
    window.addEventListener('resize', sync)
    window.addEventListener('orientationchange', onOrient)
    document.addEventListener('focusin', resyncSoon)
    document.addEventListener('focusout', resyncSoon)
    return () => {
      vv?.removeEventListener('resize', sync)
      vv?.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
      window.removeEventListener('orientationchange', onOrient)
      document.removeEventListener('focusin', resyncSoon)
      document.removeEventListener('focusout', resyncSoon)
      timers.forEach(clearTimeout)
    }
  }, [])

  // Auto-grow the native <textarea> smoothly up to 128px.
  useLayoutEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = '38px'
    ta.style.height = `${Math.max(38, Math.min(ta.scrollHeight, 128))}px`
  }, [input])

  const pickImage = useCallback((file: File) => {
    if (!file || !file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const max = 1400
        const scale = Math.min(1, max / Math.max(img.width, img.height))
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.drawImage(img, 0, 0, w, h)
        const url = canvas.toDataURL('image/jpeg', 0.82)
        setAttached({ url, b64: url.split(',')[1] || '', mime: 'image/jpeg' })
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  }, [])

  const copyMsg = (text: string, i: number) => {
    hapticTap()
    const flash = () => {
      setCopiedIdx(i)
      setTimeout(() => setCopiedIdx((c) => (c === i ? null : c)), 1400)
    }
    try {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(flash).catch(() => fallbackCopy(text, flash))
      } else {
        fallbackCopy(text, flash)
      }
    } catch {
      fallbackCopy(text, flash)
    }
  }

  const fallbackCopy = (text: string, flash: () => void) => {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.readOnly = false
      ta.style.position = 'fixed'
      ta.style.top = '0'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.focus()
      ta.setSelectionRange(0, text.length)
      document.execCommand('copy')
      ta.remove()
    } catch { /* ignore */ }
    flash()
  }

  const active = threads.find((t) => t.id === activeId) || threads[0]
  const msgs = active?.msgs ?? [GREETING]

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ threads, activeId })) } catch { /* ignore */ }
  }, [threads, activeId])

  useEffect(() => {
    const el = scrollRef.current
    if (el) requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }))
  }, [msgs, activeId, isKbOpen, busy])

  const setMsgs = (v: Msg[] | ((p: Msg[]) => Msg[])) => {
    setStore((s) => {
      const cur = s.threads.find((t) => t.id === s.activeId)
      const nextMsgs = typeof v === 'function' ? (v as (p: Msg[]) => Msg[])(cur?.msgs ?? [GREETING]) : v
      return { ...s, threads: s.threads.map((t) => t.id === s.activeId ? { ...t, msgs: nextMsgs, updatedAt: Date.now() } : t) }
    })
  }

  const newChat = () => {
    hapticTap()
    setPending(null)
    setRecentOpen(false)
    setInput('')
    setStore((s) => {
      const cur = s.threads.find((t) => t.id === s.activeId)
      if (cur && cur.msgs.length <= 1) return s
      const t: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }
      return { threads: [t, ...s.threads].slice(0, MAX_THREADS), activeId: t.id }
    })
  }

  const selectThread = (id: string) => {
    hapticTap()
    setPending(null)
    setRecentOpen(false)
    setStore((s) => ({ ...s, activeId: id }))
  }

  const deleteThread = (id: string) => setStore((s) => {
    const remaining = s.threads.filter((t) => t.id !== id)
    if (!remaining.length) {
      const t: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }
      return { threads: [t], activeId: t.id }
    }
    return { threads: remaining, activeId: s.activeId === id ? remaining[0].id : s.activeId }
  })

  const clearAll = () => confirm({ title: 'Delete all chats?', message: 'This cannot be undone.', run: () => doClearAll() })
  const doClearAll = () => {
    setPending(null)
    setRecentOpen(false)
    const t: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }
    setStore({ threads: [t], activeId: t.id })
  }

  const send = useCallback(async (text: string) => {
    const img = attached
    if ((!text.trim() && !img) || busy) return
    const msgText = text.trim() || (img ? "Here's a picture — take a look and tell me what's relevant to my finances." : '')
    const next = [...msgs, { role: 'user' as const, content: text.trim(), at: Date.now(), ...(img ? { image: img.url } : {}) }]
    setMsgs(next)
    setInput('')
    setAttached(null)
    if (typeof window !== 'undefined' && window.innerWidth <= 640) {
      taRef.current?.blur()
    }
    setBusy(true)
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msgText,
          history: msgs.filter((m, i) => i > 0).map((m) => ({ role: m.role, content: m.content })),
          clientDate: today(),
          image: img ? { data: img.b64, mimeType: img.mime } : undefined,
        }),
      })
      const data = await res.json()
      if (data.actions?.length) {
        setPending(data.actions)
      } else {
        const reply = data.reply || data.error || 'Something went wrong.'
        setMsgs([...next, { role: 'assistant', content: reply, at: Date.now() }])
      }
    } catch {
      setMsgs([...next, { role: 'assistant', content: 'Network error — please try again.', at: Date.now() }])
    } finally {
      setBusy(false)
    }
  }, [attached, busy, msgs]) // eslint-disable-line react-hooks/exhaustive-deps
  sendRef.current = send

  // Escape closes popover/sheet; global paste catches screenshot images anywhere.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (recentOpen) setRecentOpen(false)
        else closeAll()
      }
    }
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items || [])
      const imgFile = items.find((it) => it.type.startsWith('image/'))?.getAsFile()
      if (imgFile) {
        e.preventDefault()
        pickImage(imgFile)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('paste', onPaste)
    }
  }, [recentOpen, closeAll, pickImage])

  const askedRef = useRef(false)
  useEffect(() => {
    if (!initialPrompt || askedRef.current) return
    askedRef.current = true
    sendRef.current(initialPrompt)
  }, [initialPrompt])

  const confirmAction = async () => {
    if (!pending) return
    setBusy(true)
    let okCount = 0
    const fails: string[] = []
    for (const act of pending) {
      try {
        const res = await runChatAction(act.name, act.args)
        if (res.ok) okCount++
        else {
          const e = await res.json().catch(() => ({}))
          fails.push(`${act.label} (${e.error || 'rejected'})`)
        }
      } catch (err: any) {
        fails.push(`${act.label} (${err.message})`)
      }
    }
    if (okCount) {
      hapticSuccess()
      window.dispatchEvent(new CustomEvent('transaction-added'))
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    }
    const lines: string[] = []
    if (okCount) lines.push(`✅ Done — ${okCount} change${okCount !== 1 ? 's' : ''} saved.`)
    if (fails.length) lines.push(`⚠️ ${fails.length} couldn't be applied:\n${fails.map((f) => `- ${f}`).join('\n')}`)
    const summary = lines.join('\n\n') || 'Nothing changed.'
    setMsgs((m) => [...m, { role: 'assistant', content: summary, at: Date.now() }])
    setPending(null)
    setBusy(false)
  }

  const cancelAction = () => {
    setMsgs((m) => [...m, { role: 'assistant', content: 'Okay, cancelled — nothing was saved.', at: Date.now() }])
    setPending(null)
  }

  const recents = [...threads].sort((a, b) => b.updatedAt - a.updatedAt)
  const canSend = input.trim().length > 0 || !!attached

  return createPortal(
    <div className="modal-backdrop gemini-backdrop" onClick={closeAll}>
      {confirmNode}
      <div
        ref={sheetRef}
        className="modal-card glass gemini-sheet"
        onClick={(e) => { e.stopPropagation(); setRecentOpen(false) }}
      >
        {/* Unified Header */}
        <div
          className="gemini-header"
          onTouchMove={(e) => e.preventDefault()}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 999,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                flexShrink: 0,
              }}
            >
              <Sparkles size={16} />
            </span>
            <span style={{ fontSize: 'var(--fs-md)', fontWeight: 700, letterSpacing: '-0.015em' }}>
              Assistant
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button className="vision-pill" style={{ padding: '7px 10px' }} aria-label="New chat" title="New chat" onClick={newChat}>
              <SquarePen size={16} />
            </button>
            <button
              className="vision-pill"
              style={{ padding: '7px 10px' }}
              aria-label="Recent chats"
              title="Recent chats"
              aria-expanded={recentOpen}
              onClick={(e) => { e.stopPropagation(); setRecentOpen((v) => !v) }}
            >
              <History size={16} />
            </button>
            <button className="modal-x" aria-label="Close" onClick={closeAll}>Done</button>
          </div>

          {recentOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="vision-card"
              style={{
                position: 'absolute',
                top: 'calc(100% - 2px)',
                right: 16,
                zIndex: 10,
                width: 'min(300px, 82vw)',
                maxHeight: 320,
                overflowY: 'auto',
                padding: 8,
                gap: 4,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px 2px', fontSize: 'var(--fs-2xs)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                <History size={12} /> Recent chats
              </div>
              {recents.map((t) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => selectThread(t.id)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      gap: 8,
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 12,
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 'var(--fs-xs)',
                      fontFamily: 'inherit',
                      background: t.id === activeId ? 'var(--kpi-bg)' : 'transparent',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleOf(t)}</span>
                    <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', flexShrink: 0 }}>{ago(t.updatedAt)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteThread(t.id)}
                    aria-label="Delete chat"
                    style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 10, border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 'var(--fs-xs)' }}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={clearAll}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 12,
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 'var(--fs-xs)',
                  fontFamily: 'inherit',
                  background: 'transparent',
                  color: 'var(--expense-ink)',
                  fontWeight: 600,
                  marginTop: 2,
                }}
              >
                <Trash2 size={13} /> Clear all chats
              </button>
            </div>
          )}
        </div>

        {/* Editorial Gemini Conversation Feed */}
        <div
          ref={scrollRef}
          onClick={(e) => {
            if (isKbOpen && !(e.target as HTMLElement).closest('button, a, textarea, input')) {
              taRef.current?.blur()
            }
          }}
          className="modal-scroll-body"
          style={{ padding: '6px 18px 16px', display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          {msgs.length === 1 ? (
            <div style={{ display: 'grid', gap: 18, paddingTop: '6vh', paddingBottom: 12 }}>
              <div style={{ display: 'grid', gap: 6, padding: '0 2px' }}>
                <div style={{ fontSize: 'clamp(24px, 6vw, 32px)', fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.15 }}>
                  How can I help?
                </div>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', lineHeight: 1.45, maxWidth: 420 }}>
                  {GREETING.content}
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="vision-pill"
                    onClick={(e) => { e.stopPropagation(); send(s) }}
                    style={{
                      fontSize: 'var(--fs-xs)',
                      fontWeight: 600,
                      padding: '9px 14px',
                      whiteSpace: 'normal',
                      textAlign: 'left',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            msgs.map((m, i) => {
              if (m.role === 'user') {
                return (
                  <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                    {m.at && <div style={{ alignSelf: 'center', fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', marginBottom: 4 }}>{timeOf(m.at)}</div>}
                    <div className="gemini-user-bubble">
                      {m.image && (
                        <img src={m.image} alt="attachment" style={{ display: 'block', maxWidth: 220, width: '100%', borderRadius: 14, marginBottom: m.content ? 8 : 0 }} />
                      )}
                      {m.content}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setInput(m.content)
                        requestAnimationFrame(() => {
                          const ta = taRef.current
                          if (!ta) return
                          ta.focus()
                          const len = m.content.length
                          ta.setSelectionRange(len, len)
                        })
                      }}
                      style={{ background: 'none', border: 'none', padding: '2px 6px', fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <Pencil size={11} /> Edit
                    </button>
                  </div>
                )
              }

              const prevUser = msgs.slice(0, i).reverse().find((x) => x.role === 'user')
              return (
                <div key={i} style={{ display: 'grid', gap: 6, padding: '2px 2px' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--accent)', fontSize: 'var(--fs-2xs)', fontWeight: 700, letterSpacing: '0.03em' }}>
                    <Sparkles size={13} /> Assistant
                  </div>
                  <div style={{ fontSize: 'var(--fs-base)', lineHeight: 1.58, color: 'var(--text-primary)' }}>
                    <Markdown text={m.content} />
                  </div>
                  {i > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); copyMsg(m.content, i) }}
                        aria-label="Copy reply"
                        style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: copiedIdx === i ? 'var(--accent)' : 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--fs-2xs)', fontWeight: 600 }}
                      >
                        {copiedIdx === i ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                      </button>
                      {prevUser && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); sendRef.current(prevUser.content) }}
                          aria-label="Retry"
                          style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--fs-2xs)', fontWeight: 600 }}
                        >
                          <RotateCcw size={12} /> Retry
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}

          {busy && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 2px', color: 'var(--text-muted)', fontSize: 'var(--fs-sm)', fontWeight: 500 }}>
              <span className="gemini-pulse-dot" /> Thinking…
            </div>
          )}
        </div>

        {/* Confirm-before-write card */}
        {pending && (
          <div className="chat-confirm" style={{ flexShrink: 0, margin: '0 14px 10px', padding: 14, borderRadius: 22, background: 'var(--kpi-bg)', display: 'grid', gap: 10 }}>
            <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--text-muted)' }}>
              {pending.length > 1 ? `Confirm ${pending.length} changes` : 'Confirm change'}
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {pending.map((p, i) => (
                <div key={i} className="vision-row" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 'var(--fs-sm)', lineHeight: 1.4, padding: '10px 12px' }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent)', flexShrink: 0, marginTop: 6 }} />
                  <span>{p.label}</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="vision-cta" style={{ flex: 1, padding: '10px 16px', fontSize: 'var(--fs-sm)' }} disabled={busy} onClick={confirmAction}>
                <Check size={15} /> Confirm
              </button>
              <button className="vision-pill" disabled={busy} onClick={cancelAction} style={{ fontSize: 'var(--fs-sm)', color: 'var(--expense-ink)' }}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Unified Native-Keyboard Composer Dock (swipe down to dismiss keyboard) */}
        <div
          className={`gemini-dock${isKbOpen ? ' is-kb-open' : ''}`}
          onTouchStart={(e) => {
            dockTouchYRef.current = e.touches[0]?.clientY ?? null
          }}
          onTouchMove={(e) => {
            const startY = dockTouchYRef.current
            const y = e.touches[0]?.clientY
            if (startY != null && y != null && y - startY > 22) {
              taRef.current?.blur()
              dockTouchYRef.current = null
            }
          }}
          onTouchEnd={() => {
            dockTouchYRef.current = null
          }}
        >
          {attached && (
            <div style={{ position: 'relative', width: 62, height: 62, marginBottom: 8, marginLeft: 4 }}>
              <img src={attached.url} alt="to send" style={{ width: 62, height: 62, objectFit: 'cover', borderRadius: 14 }} />
              <button
                type="button"
                onClick={() => setAttached(null)}
                aria-label="Remove image"
                style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 999, border: 'none', background: '#16181d', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
              >
                <X size={12} />
              </button>
            </div>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) pickImage(f)
              e.target.value = ''
            }}
          />

          <div className="gemini-composer">
            <button
              type="button"
              onClick={() => { hapticTap(); fileRef.current?.click() }}
              aria-label="Attach screenshot"
              title="Attach screenshot"
              style={{ width: 38, height: 38, flexShrink: 0, borderRadius: 999, border: 'none', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <ImagePlus size={19} />
            </button>

            <textarea
              ref={taRef}
              className="gemini-textarea"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything…"
              enterKeyHint="send"
              autoComplete="on"
              autoCorrect="on"
              autoCapitalize="sentences"
              spellCheck={true}
              autoFocus={Boolean(initialInput)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (canSend && !busy) {
                    if (window.innerWidth <= 640) taRef.current?.blur()
                    send(input)
                  }
                }
              }}
            />

            <button
              type="button"
              className={`gemini-send-btn${canSend && !busy ? ' is-ready' : ''}`}
              disabled={!canSend || busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { hapticTap(); send(input) }}
              aria-label="Send"
            >
              <ArrowUp size={19} strokeWidth={2.3} />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
