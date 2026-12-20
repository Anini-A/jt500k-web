'use client'

import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { SquarePen, History, ArrowUp, Trash2, Check, X, AudioLines, MessageSquare, ImagePlus, Copy, RotateCcw, Pencil, MoreHorizontal } from 'lucide-react'
import { today } from '@/lib/date'
import { useConfirm } from './Feedback'
import { useLockScroll } from '@/lib/lockScroll'
import {
  GREETING, MAX_THREADS, STORE_KEY, SUGGESTIONS,
  ago, loadStore, timeOf, titleOf, uid,
  type Msg, type PendingAction, type Thread,
} from './chat/types'
import { Markdown } from './chat/Markdown'
import { VoiceWave } from './chat/VoiceWave'
import { runChatAction } from './chat/actions'
import { useVoiceSession } from './chat/useVoiceSession'

// Centered modal chat (opened from the header nav). Fixed size — it never grows
// while you type; only the message area scrolls. Threads are persisted so you
// can resume, start a new chat, or jump back to a recent one.
export default function ChatWidget({ onClose, initialPrompt, initialInput }: { onClose: () => void; initialPrompt?: string; initialInput?: string }) {
  const { confirm, confirmNode } = useConfirm()
  useLockScroll(true) // same as the other sheets — the page behind must not move
  // The keyboard doesn't shrink the layout viewport, only the visual one, so a sheet sized
  // in dvh keeps its full height and the composer ends up behind the keys. Measuring the
  // difference gives the keyboard's height; the sheet then shortens by exactly that and
  // grows back when the keyboard goes away. It never gets taller than it starts.
  const [kb, setKb] = useState(0)
  useEffect(() => {
    const v = typeof window !== 'undefined' ? window.visualViewport : null
    if (!v) return
    const sync = () => setKb(Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop)))
    sync()
    v.addEventListener('resize', sync)
    v.addEventListener('scroll', sync)
    return () => { v.removeEventListener('resize', sync); v.removeEventListener('scroll', sync) }
  }, [])
  // the sheet just got shorter or taller — hold the newest message at the bottom
  useEffect(() => {
    const el = scrollRef.current
    if (el) requestAnimationFrame(() => el.scrollTo(0, el.scrollHeight))
  }, [kb])

  const [{ threads, activeId }, setStore] = useState(loadStore)
  const [input, setInput] = useState(initialInput ?? '')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingAction[] | null>(null)
  const [recentOpen, setRecentOpen] = useState(false)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null) // "Copied ✓" flash
  const [actionIdx, setActionIdx] = useState<number | null>(null) // which message's long-press menu is open
  const [attached, setAttached] = useState<{ url: string; b64: string; mime: string } | null>(null) // staged image for the next send
  const fileRef = useRef<HTMLInputElement>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const sendRef = useRef<(t: string) => void>(() => {})

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current)
  }, [])

  const {
    listening,
    speaking,
    voiceMode,
    voiceModeRef,
    micOK,
    voiceError,
    liveText,
    lastHeardRef,
    levelRef,
    voiceBgRef,
    say,
    stopSpeaking,
    relisten,
    onTalk,
    toggleVoice,
    endVoiceConversation,
  } = useVoiceSession({ sendRef, onClose, setBusy, setInput })

  // X button: close the whole widget from either mode, interrupting anything in flight.
  const closeAll = () => {
    stopSpeaking()
    endVoiceConversation(false)
    onClose()
  }

  // stage an image for the next send — downscaled to keep the request small/fast
  const pickImage = (file: File) => {
    if (!file || !file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const max = 1400
        const scale = Math.min(1, max / Math.max(img.width, img.height))
        const w = Math.round(img.width * scale), h = Math.round(img.height * scale)
        const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h
        const ctx = canvas.getContext('2d'); if (!ctx) return
        ctx.drawImage(img, 0, 0, w, h)
        const url = canvas.toDataURL('image/jpeg', 0.82)
        setAttached({ url, b64: url.split(',')[1] || '', mime: 'image/jpeg' })
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  }

  // copy a chat bubble's text — called from the Copy button (a real tap → clipboard allowed)
  const copyMsg = (text: string, i: number) => {
    const flash = () => { setActionIdx(null); setCopiedIdx(i); setTimeout(() => setCopiedIdx((c) => (c === i ? null : c)), 1400) }
    try {
      if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).then(flash).catch(() => fallbackCopy(text, flash)) }
      else fallbackCopy(text, flash)
    } catch { fallbackCopy(text, flash) }
  }
  const fallbackCopy = (text: string, flash: () => void) => {
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.readOnly = false
      ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.opacity = '0'
      document.body.appendChild(ta); ta.focus(); ta.setSelectionRange(0, text.length)
      document.execCommand('copy'); ta.remove()
    } catch { /* ignore */ }
    flash()
  }

  const active = threads.find((t) => t.id === activeId) || threads[0]
  const msgs = active?.msgs ?? [GREETING]

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ threads, activeId })) } catch { /* ignore */ }
  }, [threads, activeId])

  useEffect(() => {
    scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight)
  }, [msgs, activeId])

  // auto-grow the composer as you type / wrap, up to a max then scroll
  useEffect(() => {
    const el = taRef.current
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 160) + 'px' }
  }, [input])

  // update the active thread's messages (accepts a value or updater fn)
  const setMsgs = (v: Msg[] | ((p: Msg[]) => Msg[])) => {
    setStore((s) => {
      const cur = s.threads.find((t) => t.id === s.activeId)
      const nextMsgs = typeof v === 'function' ? (v as (p: Msg[]) => Msg[])(cur?.msgs ?? [GREETING]) : v
      return { ...s, threads: s.threads.map((t) => t.id === s.activeId ? { ...t, msgs: nextMsgs, updatedAt: Date.now() } : t) }
    })
  }

  const newChat = () => {
    setPending(null); setRecentOpen(false)
    setStore((s) => {
      const cur = s.threads.find((t) => t.id === s.activeId)
      if (cur && cur.msgs.length <= 1) return s // already a fresh chat
      const t: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }
      return { threads: [t, ...s.threads].slice(0, MAX_THREADS), activeId: t.id }
    })
  }

  const selectThread = (id: string) => { setPending(null); setRecentOpen(false); setStore((s) => ({ ...s, activeId: id })) }

  const deleteThread = (id: string) => setStore((s) => {
    const remaining = s.threads.filter((t) => t.id !== id)
    if (!remaining.length) { const t: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }; return { threads: [t], activeId: t.id } }
    return { threads: remaining, activeId: s.activeId === id ? remaining[0].id : s.activeId }
  })

  const clearAll = () => confirm({ title: 'Delete all chats?', message: 'This cannot be undone.', run: () => doClearAll() })
  const doClearAll = () => {
    setPending(null); setRecentOpen(false)
    const t: Thread = { id: uid(), msgs: [GREETING], updatedAt: Date.now() }
    setStore({ threads: [t], activeId: t.id })
  }

  const send = async (text: string) => {
    const img = attached
    if ((!text.trim() && !img) || busy) return
    stopSpeaking() // cut off any answer being read
    const msgText = text.trim() || (img ? "Here's a picture — take a look and tell me what's relevant to my finances." : '')
    const next = [...msgs, { role: 'user' as const, content: text.trim(), at: Date.now(), ...(img ? { image: img.url } : {}) }]
    setMsgs(next)
    setInput('')
    setAttached(null)
    setBusy(true)
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msgText,
          history: msgs.filter((m, i) => i > 0).map((m) => ({ role: m.role, content: m.content })),
          clientDate: today(), // the user's LOCAL date, so "today/this month" is correct
          voice: voiceModeRef.current, // short, speakable answers in conversation mode
          image: img ? { data: img.b64, mimeType: img.mime } : undefined,
        }),
      })
      const data = await res.json()
      const resume = () => { relisten() }
      if (data.actions?.length) {
        setPending(data.actions)
        if (voiceModeRef.current) say(data.actions.length === 1 ? `${data.actions[0].label}. Confirm or cancel?` : `${data.actions.length} changes. Confirm or cancel?`)
      } else {
        const reply = data.reply || data.error || 'Something went wrong.'
        setMsgs([...next, { role: 'assistant', content: reply, at: Date.now() }])
        if (voiceModeRef.current && data.reply) say(reply, resume); else resume()
      }
    } catch {
      setMsgs([...next, { role: 'assistant', content: 'Network error — please try again.', at: Date.now() }])
    } finally {
      setBusy(false)
    }
  }
  sendRef.current = send

  // Opened from a quick action: ask the question straight away rather than making the
  // user retype what they just tapped. Fires once, never on a re-render.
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
        else { const e = await res.json().catch(() => ({})); fails.push(`${act.label} (${e.error || 'rejected'})`) }
      } catch (err: any) {
        fails.push(`${act.label} (${err.message})`)
      }
    }
    if (okCount) window.dispatchEvent(new CustomEvent('transaction-added'))
    const lines: string[] = []
    if (okCount) lines.push(`✅ Done — ${okCount} change${okCount !== 1 ? 's' : ''} saved.`)
    if (fails.length) lines.push(`⚠️ ${fails.length} couldn't be applied:\n${fails.map((f) => `- ${f}`).join('\n')}`)
    const summary = lines.join('\n\n') || 'Nothing changed.'
    setMsgs((m) => [...m, { role: 'assistant', content: summary, at: Date.now() }])
    setPending(null)
    setBusy(false)
    if (voiceModeRef.current) say(okCount ? `Done. ${okCount} change${okCount !== 1 ? 's' : ''} saved.` : summary, () => { relisten() })
  }

  const cancelAction = () => {
    setMsgs((m) => [...m, { role: 'assistant', content: 'Okay, cancelled — nothing was saved.', at: Date.now() }])
    setPending(null)
    if (voiceModeRef.current) say('Cancelled.', () => { relisten() })
  }

  const recents = [...threads].sort((a, b) => b.updatedAt - a.updatedAt)

  const roundBtn: React.CSSProperties = { width: 38, height: 38, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-primary)', cursor: 'pointer' }

  return createPortal(
    <div className="modal-backdrop" onClick={onClose} style={{ paddingBottom: kb || undefined }}>
      {confirmNode}
      <div className="modal-card chat-sheet glass" onClick={(e) => { e.stopPropagation(); setRecentOpen(false) }}
        style={{ ['--kb' as string]: `${kb}px`, width: 'min(720px, 100%)', padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--surface-1)', position: 'relative' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', borderBottom: '1px solid var(--border)', position: 'relative' }}>
          <button style={roundBtn} aria-label="Close" title="Close" onClick={closeAll}><X size={20} /></button>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 7, paddingLeft: 2 }}>
            <span style={{ fontSize: 'var(--fs-md)', fontWeight: 650, letterSpacing: '-0.01em' }}>{voiceMode ? 'Voice' : 'Assistant'}</span>
            {voiceMode && <AudioLines size={15} style={{ color: 'var(--accent)' }} />}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button style={roundBtn} aria-label="New chat" title="New chat" onClick={newChat}><SquarePen size={19} /></button>
            <button style={roundBtn} aria-label="More" title="More" aria-expanded={recentOpen}
              onClick={(e) => { e.stopPropagation(); setRecentOpen((v) => !v) }}><MoreHorizontal size={19} /></button>
          </div>

          {recentOpen && (
            <div onClick={(e) => e.stopPropagation()}
              style={{ position: 'absolute', top: 52, right: 12, zIndex: 5, width: 'min(320px, 80%)', maxHeight: 320, overflowY: 'auto', background: 'var(--surface-1)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--glass-shadow)', padding: 6 }}>
              <button onClick={() => { setRecentOpen(false); toggleVoice() }} disabled={!voiceMode && !micOK}
                title={micOK ? '' : 'Microphone unavailable'}
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '9px 10px', borderRadius: 'var(--radius-xs)', border: 'none', cursor: micOK || voiceMode ? 'pointer' : 'not-allowed', fontSize: 'var(--fs-sm)', fontFamily: 'inherit', background: 'transparent', color: 'var(--text-primary)', fontWeight: 600, opacity: micOK || voiceMode ? 1 : 0.5 }}>
                {voiceMode ? <><MessageSquare size={15} /> Switch to chat</> : <><AudioLines size={15} /> Voice mode</>}
              </button>
              {recents.length > 0 && (
                <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 10px 4px', borderTop: '1px solid var(--border)', marginTop: 4 }}>
                  <History size={13} /> Recent chats
                </div>
              )}
              {recents.map((t) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <button onClick={() => selectThread(t.id)}
                    style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, textAlign: 'left', padding: '9px 10px', borderRadius: 'var(--radius-xs)', border: 'none', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontFamily: 'inherit', background: t.id === activeId ? 'var(--kpi-bg)' : 'transparent', color: 'var(--text-primary)' }}>
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleOf(t)}</span>
                    <span className="stat-label" style={{ flexShrink: 0 }}>{ago(t.updatedAt)}</span>
                  </button>
                  <button onClick={() => deleteThread(t.id)} aria-label="Delete chat" title="Delete chat"
                    style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 'var(--radius-xs)', border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 'var(--fs-sm)' }}>✕</button>
                </div>
              ))}
              <div style={{ borderTop: '1px solid var(--border)', marginTop: 4, paddingTop: 4 }}>
                <button onClick={clearAll}
                  style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', textAlign: 'left', padding: '9px 10px', borderRadius: 'var(--radius-xs)', border: 'none', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontFamily: 'inherit', background: 'transparent', color: 'var(--expense)', fontWeight: 600 }}><Trash2 size={14} /> Clear all chats</button>
              </div>
            </div>
          )}
        </div>

        {voiceMode ? (
          /* ── VOICE MODE ── */
          <div ref={voiceBgRef}
            className={`voice-body ${pending ? 'is-idle' : listening ? 'is-listening' : busy ? 'is-thinking' : speaking ? 'is-speaking' : 'is-idle'}`}>
            <div className="voice-dots" aria-hidden />
            <div className="voice-body-inner">
              {pending ? (
                <div className="voice-top">
                  <div className="voice-status" style={{ color: 'var(--accent)' }}>Confirm {pending.length > 1 ? `${pending.length} changes` : 'this change'}</div>
                  <ul style={{ listStyle: 'none', margin: '14px 0 18px', padding: 0, display: 'grid', gap: 8, maxWidth: 460, width: '100%' }}>
                    {pending.map((p, i) => (
                      <li key={i} style={{ fontSize: 'var(--fs-md)', fontWeight: 500, color: 'var(--text-primary)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '10px 14px' }}>{p.label}</li>
                    ))}
                  </ul>
                  <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
                    <button className="btn" onClick={cancelAction} disabled={busy} style={{ background: 'var(--kpi-bg)', color: 'var(--text-secondary)', border: '1px solid var(--border)', padding: '11px 20px' }}><X size={16} /> Cancel</button>
                    <button className="btn btn-primary" onClick={confirmAction} disabled={busy} style={{ padding: '11px 24px', gap: 6 }}><Check size={16} /> Confirm</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="voice-top">
                    <div className="voice-status" style={{ color: voiceError ? 'var(--expense)' : listening ? 'var(--expense)' : busy ? 'var(--accent)' : speaking ? 'var(--income)' : 'var(--accent)' }}>
                      {voiceError ? 'Mic error' : listening ? 'Listening' : busy ? 'Thinking' : speaking ? 'Speaking' : 'Tap to talk'}
                    </div>
                    <div className="voice-caption">
                      {voiceError
                        ? voiceError
                        : listening
                          ? (liveText || <span style={{ color: 'var(--text-muted)' }}>Say something…</span>)
                          : busy
                            ? (lastHeardRef.current ? <span style={{ color: 'var(--text-secondary)' }}>“{lastHeardRef.current}”</span> : <span style={{ color: 'var(--text-muted)' }}>…</span>)
                            : ([...msgs].reverse().find((m) => m.role === 'assistant')?.content || <span style={{ color: 'var(--text-muted)' }}>Tap the wave to talk.</span>)}
                    </div>
                  </div>
                  <VoiceWave mode={listening ? 'listening' : busy ? 'thinking' : speaking ? 'speaking' : 'idle'} levelRef={levelRef} onClick={onTalk} />
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Messages */}
            <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {msgs.map((m, i) => (
                <div key={i} style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                  {m.at && <div style={{ alignSelf: 'center', fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', margin: '2px 0 6px' }}>{timeOf(m.at)}</div>}
                  <div
                    onTouchStart={() => { copyTimer.current = setTimeout(() => setActionIdx(i), 450) }}
                    onTouchEnd={() => { if (copyTimer.current) clearTimeout(copyTimer.current) }}
                    onTouchMove={() => { if (copyTimer.current) clearTimeout(copyTimer.current) }}
                    onContextMenu={(e) => { e.preventDefault(); setActionIdx(i) }}
                    title="Hold for options"
                    style={{
                      maxWidth: '86%', padding: '11px 14px', borderRadius: 'var(--radius-xl)', fontSize: 'var(--fs-base)', lineHeight: 1.5, cursor: 'pointer',
                      whiteSpace: m.role === 'user' ? 'pre-wrap' : 'normal',
                      background: m.role === 'user' ? 'var(--accent)' : 'var(--kpi-bg)',
                      color: m.role === 'user' ? '#fff' : 'var(--text-primary)',
                      border: m.role === 'user' ? 'none' : '1px solid var(--border)',
                      borderBottomRightRadius: m.role === 'user' ? 6 : 18,
                      borderBottomLeftRadius: m.role === 'user' ? 18 : 6,
                    }}>
                    {m.image && <img src={m.image} alt="attachment" style={{ display: 'block', maxWidth: 220, width: '100%', borderRadius: 'var(--radius-md)', marginBottom: m.content ? 8 : 0 }} />}
                    {m.content && (m.role === 'user' ? m.content : <Markdown text={m.content} />)}
                  </div>
                  {actionIdx === i && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <button className="msg-act" title="Copy" aria-label="Copy message" onClick={(e) => { e.stopPropagation(); copyMsg(m.content, i) }}><Copy size={15} /></button>
                      {m.role === 'user' ? (
                        <button className="msg-act" title="Edit" aria-label="Edit message" onClick={(e) => { e.stopPropagation(); setActionIdx(null); setInput(m.content); taRef.current?.focus() }}><Pencil size={15} /></button>
                      ) : (
                        (() => {
                          const prev = msgs.slice(0, i).reverse().find((x) => x.role === 'user')
                          return prev ? <button className="msg-act" title="Retry" aria-label="Retry" onClick={(e) => { e.stopPropagation(); setActionIdx(null); sendRef.current(prev.content) }}><RotateCcw size={15} /></button> : null
                        })()
                      )}
                    </div>
                  )}
                  {copiedIdx === i && <div style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--income)', marginTop: 3 }}>Copied ✓</div>}
                </div>
              ))}
              {busy && <div style={{ alignSelf: 'flex-start', color: 'var(--text-muted)', fontSize: 'var(--fs-sm)', padding: '0 4px' }}>Gemini is thinking…</div>}

              {msgs.length === 1 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => send(s)} style={{
                      textAlign: 'left', padding: '8px 10px', borderRadius: 'var(--radius-sm)', cursor: 'pointer',
                      background: 'transparent', border: '1px solid var(--border)', color: 'var(--accent)', fontSize: 'var(--fs-sm)',
                    }}>{s}</button>
                  ))}
                </div>
              )}
            </div>

            {/* Confirm-before-write card */}
            {pending && (
              <div className="chat-confirm" style={{ flexShrink: 0, padding: '12px 14px', borderTop: '1px solid var(--border)', background: 'var(--kpi-bg)' }}>
                <div className="stat-label" style={{ marginBottom: 8 }}>
                  {pending.length > 1 ? `${pending.length} changes to make` : 'One change to make'}
                </div>
                <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
                  {pending.map((p, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '9px 11px', borderRadius: 'var(--radius-md)', background: 'var(--surface-1)', border: '1px solid var(--border)', fontSize: 'var(--fs-base)', lineHeight: 1.4 }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent)', flexShrink: 0, marginTop: 6 }} />
                      <span>{p.label}</span>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center', padding: '9px 14px', gap: 6 }} disabled={busy} onClick={confirmAction}><Check size={15} /> Confirm</button>
                  <button className="btn" style={{ background: 'var(--expense-soft)', color: 'var(--expense-ink)', border: '1px solid var(--expense)', padding: '9px 14px', gap: 6 }} disabled={busy} onClick={cancelAction}><X size={15} /> Cancel</button>
                </div>
              </div>
            )}

            {/* Composer */}
            <form onSubmit={(e) => { e.preventDefault(); send(input) }}
              style={{ flexShrink: 0, padding: '10px 12px 8px', borderTop: '1px solid var(--border)' }}>
              {attached && (
                <div style={{ position: 'relative', width: 64, height: 64, marginBottom: 8 }}>
                  <img src={attached.url} alt="to send" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }} />
                  <button type="button" onClick={() => setAttached(null)} aria-label="Remove image"
                    style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 'var(--radius-pill)', border: 'none', background: 'var(--expense)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}>
                    <X size={13} />
                  </button>
                </div>
              )}
              <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) pickImage(f); e.target.value = '' }} />
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <button type="button" onClick={() => fileRef.current?.click()} aria-label="Attach image" title="Attach a picture"
                  style={{ width: 44, height: 44, flexShrink: 0, borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-secondary)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <ImagePlus size={20} />
                </button>
                <textarea
                  ref={taRef} value={input} rows={1} onChange={(e) => setInput(e.target.value)}
                  enterKeyHint="enter"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.shiftKey) return
                    if (typeof window !== 'undefined' && !window.matchMedia('(pointer: fine)').matches) return
                    e.preventDefault(); send(input)
                  }}
                  onPaste={(e) => { const f = Array.from(e.clipboardData.items).find((it) => it.type.startsWith('image/'))?.getAsFile(); if (f) { e.preventDefault(); pickImage(f) } }}
                  placeholder="Ask anything" autoFocus
                  style={{ flex: 1, minWidth: 0, padding: '11px 16px', borderRadius: 'var(--radius-2xl)', border: '1px solid var(--border)', background: 'var(--kpi-bg)', color: 'var(--text-primary)', fontSize: 'var(--fs-lg)', fontFamily: 'inherit', lineHeight: 1.4, resize: 'none', maxHeight: 160, overflowY: 'auto' }}
                />
                <button type="submit" disabled={busy || (!input.trim() && !attached)} aria-label="Send"
                  style={{ width: 44, height: 44, flexShrink: 0, borderRadius: 'var(--radius-pill)', border: 'none', cursor: (input.trim() || attached) ? 'pointer' : 'default', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: (input.trim() || attached) ? 'var(--accent)' : 'var(--border)', color: '#fff', opacity: busy ? 0.6 : 1 }}>
                  <ArrowUp size={20} />
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
