'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ImagePlus, Plus, Save, Settings2, Trash2 } from 'lucide-react'
import { getJSON, cachedValue } from '@/lib/fresh'
import { hapticSuccess } from '@/lib/haptics'
import { signedRowAmount } from '@/lib/draftTotals'
import { findDuplicateMatch, type LoggedTxn } from '@/lib/duplicateCheck'
import { today } from '@/lib/date'
import {
  cell, isDate, money, rowValid,
  type Card, type Category, type ConfirmDeleteTarget, type Draft, type Row,
} from './types'

export function ImportTab({
  cats,
  saving,
  setSaving,
  onClose,
  showFlash,
  onRequestDelete,
  resetSeq,
}: {
  cats: Category[]
  saving: boolean
  setSaving: (b: boolean) => void
  onClose: () => void
  showFlash: (m: string) => void
  onRequestDelete: (t: ConfirmDeleteTarget) => void
  resetSeq: number
}) {
  const [raw, setRaw] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [cards, setCards] = useState<Card[]>([])
  const [selectedCard, setSelectedCard] = useState('')
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [draftId, setDraftId] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(true)
  const [expandedRow, setExpandedRow] = useState<number | null>(null)
  const [manageCardsOpen, setManageCardsOpen] = useState(false)
  const [expandedCard, setExpandedCard] = useState<string | null>(null)
  const [newCard, setNewCard] = useState('')
  const [parsing, setParsing] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [importErr, setImportErr] = useState('')
  const [images, setImages] = useState<{ id: string; data: string; mime: string; preview: string }[]>([])
  const [existingTxns, setExistingTxns] = useState<LoggedTxn[]>(() => cachedValue<LoggedTxn[]>('/api/data') ?? [])

  const loadCards = useCallback(() => getJSON('/api/cards').then((d) => Array.isArray(d) && setCards(d)).catch(() => {}), [])
  const loadDrafts = useCallback(() => getJSON('/api/drafts').then((d) => Array.isArray(d) && setDrafts(d)).catch(() => {}), [])
  const loadExisting = useCallback(() => getJSON('/api/data').then((d) => Array.isArray(d) && setExistingTxns(d)).catch(() => {}), [])

  useEffect(() => {
    loadCards()
    loadDrafts()
    loadExisting()
  }, [loadCards, loadDrafts, loadExisting])

  useEffect(() => {
    if (!selectedCard && cards.length) setSelectedCard(cards[0].name)
  }, [cards, selectedCard])

  useEffect(() => {
    if (resetSeq === 0) return
    setRaw('')
    setRows([])
    setImages([])
    setDraftId(null)
    setAddOpen(true)
    setExpandedRow(null)
    setExpandedCard(null)
    setImportErr('')
    setManageCardsOpen(false)
  }, [resetSeq])

  const logBatch = async () => {
    const valid = (rows ?? []).filter(rowValid)
    const invalid = (rows ?? []).filter((r) => !rowValid(r))
    if (!valid.length) return
    setSaving(true)
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(valid.map((r) => ({
          date: r.date, description: r.description, category: r.category, type: r.type, amount: parseFloat(r.amount),
        }))),
      })
      if (!res.ok) { setImportErr((await res.json()).error || 'Could not save.'); return }
      hapticSuccess()
      window.dispatchEvent(new CustomEvent('transaction-added'))
      if (invalid.length) {
        try {
          if (draftId) {
            await fetch('/api/drafts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: draftId, rows: invalid }) })
          } else {
            const d = await fetch('/api/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: invalid }) }).then((r) => r.json())
            setDraftId(d.id)
          }
          await loadDrafts()
          window.dispatchEvent(new CustomEvent('drafts-changed'))
        } catch { /* worst case the rows stay on screen */ }
        setRows(invalid)
        setImportErr('')
        showFlash(`Logged ${valid.length} · ${invalid.length} kept to fix`)
      } else {
        if (draftId) await fetch(`/api/drafts?id=${draftId}`, { method: 'DELETE' }).catch(() => {})
        onClose()
      }
    } finally {
      setSaving(false)
    }
  }

  const addImageFiles = (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        const scale = Math.min(1, 1200 / Math.max(img.width, img.height))
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        canvas.getContext('2d')?.drawImage(img, 0, 0, w, h)
        const preview = canvas.toDataURL('image/jpeg', 0.7)
        URL.revokeObjectURL(url)
        setImages((prev) => [...prev, { id: Math.random().toString(36).slice(2), data: preview.split(',')[1], mime: 'image/jpeg', preview }])
      }
      img.onerror = () => URL.revokeObjectURL(url)
      img.src = url
    }
  }

  const onPasteInput = (e: React.ClipboardEvent) => {
    const imgFiles = Array.from(e.clipboardData.items).filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean) as File[]
    if (imgFiles.length) { e.preventDefault(); addImageFiles(imgFiles) }
  }

  const formatWithAI = async () => {
    if (!raw.trim() && images.length === 0) return
    setParsing(true)
    setImportErr('')
    try {
      const payload = JSON.stringify({ text: raw, images: images.map((i) => ({ data: i.data, mime: i.mime })), today: today() })
      const send = () => fetch('/api/import/parse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload })
      const res = await send().catch(() => new Promise<Response>((ok, no) => setTimeout(() => send().then(ok, no), 1200)))
      const body = await res.text()
      let d: any = {}
      try { d = JSON.parse(body) } catch { /* non-JSON error page */ }
      if (!res.ok || !Array.isArray(d.rows)) {
        const why = d.error || (res.status === 504 || res.status === 408 ? 'The AI took too long. Try again, or use fewer/smaller screenshots.'
          : res.status === 413 ? 'Screenshot is too large. Try a smaller or cropped one.'
          : `Server error (${res.status}). ${body.slice(0, 120)}`)
        setImportErr(why)
        return
      }
      if (d.rows.length === 0) { setImportErr('No transactions found. Check the screenshot is clear, or edit manually.'); return }
      const tagged: Row[] = d.rows.map((r: any) => ({ ...r, amount: String(r.amount), card: selectedCard || undefined }))
      setRows((prev) => [...prev, ...tagged])
      setRaw('')
      setImages([])
      setAddOpen(false)
    } catch (e: any) {
      setImportErr(/load failed|network|fetch/i.test(String(e?.message)) ? 'Connection dropped. Check your signal, keep this screen open, and tap Format again.' : 'Parse failed: ' + (e?.message || e))
    } finally {
      setParsing(false)
    }
  }

  const addCardInline = async () => {
    const name = newCard.trim()
    if (!name) return
    const res = await fetch('/api/cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
    if (res.ok) { const c = await res.json(); setNewCard(''); await loadCards(); setSelectedCard(c.name) }
    else setImportErr('Could not add card.')
  }

  const requestDeleteCard = (c: Card) => onRequestDelete({
    name: c.name,
    onConfirm: async () => {
      await fetch(`/api/cards?id=${c.id}`, { method: 'DELETE' }).catch(() => {})
      await loadCards()
      if (selectedCard === c.name) setSelectedCard('')
    },
  })

  const deleteDraft = (id: string) => onRequestDelete({
    name: 'this draft',
    onConfirm: async () => {
      await fetch(`/api/drafts?id=${id}`, { method: 'DELETE' }).catch(() => {})
      await loadDrafts()
      window.dispatchEvent(new CustomEvent('drafts-changed'))
      if (draftId === id) setDraftId(null)
    },
  })

  const saveDraft = async () => {
    if (!rows.length) return
    setSavingDraft(true)
    try {
      const payload = { rows }
      const res = draftId
        ? await fetch('/api/drafts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: draftId, ...payload }) })
        : await fetch('/api/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      if (!res.ok) { setImportErr('Could not save draft.'); return }
      const d = await res.json()
      setDraftId(d.id)
      await loadDrafts()
      window.dispatchEvent(new CustomEvent('drafts-changed'))
      setImportErr('')
      showFlash('Draft saved')
    } finally {
      setSavingDraft(false)
    }
  }

  const openDraft = (dr: Draft) => {
    setRows((dr.rows || []).map((r) => ({ ...r, amount: String(r.amount) })))
    setDraftId(dr.id)
    setAddOpen(false)
    setExpandedRow(null)
    setExpandedCard(null)
    setImportErr('')
  }

  const backToDrafts = async () => {
    if (rows.length) await saveDraft()
    setRows([])
    setDraftId(null)
    setExpandedRow(null)
    setAddOpen(true)
    setRaw('')
    setImages([])
    setImportErr('')
  }

  const updateRow = (i: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, idx) => idx === i ? { ...r, ...patch } : r))

  const grouped = {
    income: cats.filter((c) => c.type === 'income'),
    expense: cats.filter((c) => c.type === 'expense'),
    savings: cats.filter((c) => c.type === 'savings'),
  }
  const validCount = (rows ?? []).filter(rowValid).length
  const invalidCount = (rows ?? []).length - validCount
  const dupMatches = rows.map((r) => findDuplicateMatch(r, existingTxns))
  const dupCount = dupMatches.filter(Boolean).length
  const dropDuplicates = () => {
    setRows((prev) => prev.filter((r) => !findDuplicateMatch(r, existingTxns)))
    setExpandedRow(null)
    showFlash(`Removed ${dupCount} duplicate${dupCount !== 1 ? 's' : ''}`)
  }
  const cardTotals = (() => {
    const m = new Map<string, number>()
    for (const r of rows) m.set(r.card || 'Unassigned', (m.get(r.card || 'Unassigned') || 0) + signedRowAmount(r))
    return [...m.entries()]
  })()
  const validTotal = rows.filter(rowValid).reduce((s, r) => s + signedRowAmount(r), 0)

  const cardImportStats = (() => {
    const m = new Map<string, { count: number; total: number }>()
    for (const d of drafts) for (const r of d.rows || []) {
      if (!r.card) continue
      const cur = m.get(r.card) || { count: 0, total: 0 }
      cur.count += 1
      cur.total += signedRowAmount(r)
      m.set(r.card, cur)
    }
    return m
  })()

  const intakeBox = (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ border: '1.5px dashed var(--border-strong, var(--border))', borderRadius: 'var(--radius-xl)', background: 'var(--surface-1)', padding: '14px 14px 12px' }}>
        <textarea value={raw} onChange={(e) => setRaw(e.target.value)} onPaste={onPasteInput} rows={2}
          placeholder={'Paste text or an image from your bank or card — the AI cleans it up.'}
          style={{ width: '100%', border: 'none', background: 'transparent', resize: 'vertical', minHeight: 44, fontFamily: 'inherit', fontSize: 'var(--fs-base)', lineHeight: 1.5, color: 'var(--text-primary)', outline: 'none' }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, paddingTop: 12, borderTop: '1px dashed var(--border)' }}>
          <button type="button" disabled={(!raw.trim() && images.length === 0) || parsing} onClick={formatWithAI}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 14px', borderRadius: 'var(--radius-pill)', cursor: (!raw.trim() && images.length === 0) || parsing ? 'default' : 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 700, fontFamily: 'inherit', border: 'none', background: (!raw.trim() && images.length === 0) ? 'var(--surface-1)' : 'var(--accent)', color: (!raw.trim() && images.length === 0) ? 'var(--text-muted)' : '#fff' }}>
            {parsing ? 'Reading…' : `✨ Format with AI${images.length ? ` · ${images.length}` : ''}`}
          </button>
          <label aria-label="Add screenshot" title="Add a screenshot" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: 'var(--radius-pill)', cursor: 'pointer', border: '1px solid var(--border)', background: 'var(--surface-1)', color: 'var(--text-secondary)' }}>
            <ImagePlus size={16} />
            <input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={(e) => { if (e.target.files) addImageFiles(e.target.files); e.target.value = '' }} />
          </label>
        </div>
      </div>
      {images.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {images.map((im) => (
            <div key={im.id} style={{ position: 'relative' }}>
              <img src={im.preview} alt="screenshot" style={{ height: 68, width: 'auto', maxWidth: 120, objectFit: 'cover', borderRadius: 'var(--radius-xs)', border: '1px solid var(--border)' }} />
              <button type="button" onClick={() => setImages((prev) => prev.filter((x) => x.id !== im.id))} aria-label="Remove"
                style={{ position: 'absolute', top: -7, right: -7, width: 20, height: 20, borderRadius: 'var(--radius-pill)', border: 'none', background: 'var(--expense)', color: '#fff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 'var(--fs-xs)', lineHeight: 1 }}>✕</button>
            </div>
          ))}
        </div>
      )}
      {importErr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--expense)', fontWeight: 600 }}>{importErr}</div>}
    </div>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
      {rows.length === 0 && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="stat-label">Cards</span>
            <button type="button" onClick={() => setManageCardsOpen((v) => !v)} title="Add or remove cards"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 'var(--radius-pill)', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit', border: `1px solid ${manageCardsOpen ? 'var(--accent)' : 'var(--border)'}`, background: manageCardsOpen ? 'var(--accent-soft)' : 'transparent', color: 'var(--accent-ink)' }}>
              <Settings2 size={14} /> Manage
            </button>
          </div>
          {manageCardsOpen && (
            <div style={{ display: 'grid', gap: 6, padding: 12, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--surface-1)' }}>
              <span className="stat-label">Manage cards</span>
              {cards.map((c) => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '7px 4px', borderBottom: '1px solid var(--border)' }}>
                  <span style={{ fontWeight: 600 }}>{c.name}</span>
                  <button type="button" onClick={() => requestDeleteCard(c)} aria-label={`Delete ${c.name}`} title="Delete card"
                    style={{ display: 'inline-flex', padding: 6, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border)', background: 'transparent', color: 'var(--expense)', cursor: 'pointer' }}><Trash2 size={15} /></button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input value={newCard} onChange={(e) => setNewCard(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCardInline() } }}
                  placeholder="New card name (e.g. WS Visa)" style={{ ...cell, flex: 1, height: 38 }} />
                <button type="button" onClick={addCardInline} disabled={!newCard.trim()} style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 14px', height: 38, borderRadius: 'var(--radius-pill)', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600, border: '1px solid var(--accent)', background: 'var(--accent)', color: '#fff', fontFamily: 'inherit' }}>
                  <Plus size={14} /> Add
                </button>
              </div>
            </div>
          )}
          <div style={{ display: 'grid', gap: 8 }}>
            {cards.map((c) => {
              const stat = cardImportStats.get(c.name)
              const isOpen = expandedCard === c.name
              const draft = drafts.find((d) => (d.rows || []).some((r) => r.card === c.name))
              return (
                <div key={c.id} style={{ border: `1px solid ${isOpen ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 'var(--radius-lg)', background: 'var(--surface-1)', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <button type="button" onClick={() => {
                      if (draft) { openDraft(draft); setSelectedCard(c.name); return }
                      setExpandedCard(isOpen ? null : c.name)
                      setSelectedCard(c.name)
                    }} aria-expanded={isOpen}
                      style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '13px 14px', background: 'transparent', border: 'none', cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left' }}>
                      <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--fs-base)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                      <span style={{ flexShrink: 0, fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>
                        {stat ? `${stat.count} item${stat.count !== 1 ? 's' : ''} · ${money(stat.total)}` : 'No pending items'}
                      </span>
                      <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--text-muted)', transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
                    </button>
                    {draft && (
                      <button type="button" onClick={() => deleteDraft(draft.id)} aria-label={`Delete ${c.name} draft`} title="Delete draft"
                        style={{ flexShrink: 0, width: 32, height: 32, marginRight: 10, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={14} /></button>
                    )}
                  </div>
                  {isOpen && <div style={{ padding: '0 14px 14px' }}>{intakeBox}</div>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', rowGap: 8 }}>
            {(drafts.length > 0 || draftId) && (
              <button type="button" onClick={backToDrafts} disabled={savingDraft}
                style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 13px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--surface-1)', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit' }}>
                <ChevronDown size={14} style={{ transform: 'rotate(90deg)' }} /> {savingDraft ? 'Saving…' : 'All drafts'}
              </button>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', minWidth: 0 }}>
              <span style={{ minWidth: 0, display: 'inline-flex', alignItems: 'baseline', padding: '6px 13px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--surface-1)', fontSize: 'var(--fs-base)', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {rows.length} item{rows.length !== 1 ? 's' : ''} · <b style={{ color: 'var(--text-primary)', fontWeight: 700 }}>{'\u00a0' + money(validTotal)}</b>
                {cardTotals.map(([card]) => <span key={card} style={{ color: 'var(--text-secondary)', fontSize: 'var(--fs-sm)' }}>{`  ·  ${card}`}</span>)}
                {invalidCount > 0 && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>{`  ·  ${invalidCount} to fix`}</span>}
                {dupCount > 0 && <span style={{ color: 'var(--expense)', fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{`  ·  ${dupCount} dup`}</span>}
              </span>
              {dupCount > 0 && (
                <button type="button" onClick={dropDuplicates}
                  style={{ flexShrink: 0, padding: '6px 11px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--expense)', background: 'var(--expense-soft)', color: 'var(--expense)', cursor: 'pointer', fontSize: 'var(--fs-xs)', fontWeight: 700, fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                  Drop {dupCount} dup{dupCount !== 1 ? 's' : ''}
                </button>
              )}
              <button type="button" onClick={() => setAddOpen((v) => !v)} aria-label={addOpen ? 'Collapse add more' : 'Add more'} title={addOpen ? 'Collapse add more' : 'Add more'}
                style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: 'var(--radius-pill)', border: '1px solid var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent-ink)', cursor: 'pointer' }}>
                <ChevronDown size={17} style={{ transform: addOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
              </button>
            </div>
          </div>

          {addOpen && intakeBox}

          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
            {rows.map((r, i) => i).sort((a, b) => {
              const da = isDate(rows[a].date), db = isDate(rows[b].date)
              if (da !== db) return da ? 1 : -1
              if (!da) return a - b
              return rows[a].date < rows[b].date ? 1 : rows[a].date > rows[b].date ? -1 : a - b
            }).map((i) => {
              const r = rows[i]
              const badAmt = isNaN(parseFloat(r.amount)) || parseFloat(r.amount) <= 0
              const bad = badAmt || !r.category || !isDate(r.date)
              const dup = dupMatches[i]
              const rowOpen = expandedRow === i
              const dLabel = isDate(r.date) ? new Date(r.date + 'T00:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '—'
              return (
                <div key={i} style={{
                  borderRadius: 'var(--radius-xl)',
                  background: rowOpen ? 'var(--surface-1)' : 'transparent',
                  border: `1px solid ${rowOpen ? 'var(--border)' : 'transparent'}`,
                  boxShadow: rowOpen ? '0 8px 24px rgba(20, 20, 25, 0.10)' : 'none',
                  margin: rowOpen ? '6px 0' : 0,
                  transition: 'background .18s ease, box-shadow .18s ease',
                }}>
                  <button type="button" onClick={() => setExpandedRow(rowOpen ? null : i)} aria-expanded={rowOpen}
                    style={{ width: '100%', minHeight: 46, display: 'flex', alignItems: 'center', gap: 11, padding: rowOpen ? '13px 12px' : '13px 2px', background: 'transparent', border: 'none', cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left' }}>
                    <span aria-hidden style={{ flexShrink: 0, width: 6, height: 6, borderRadius: '50%', background: bad ? 'var(--text-muted)' : 'transparent' }} />
                    <span style={{ flexShrink: 0, width: 44, fontSize: 'var(--fs-xs)', fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)' }}>{dLabel}</span>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500, fontSize: 'var(--fs-md)', color: r.category ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                      {r.category || 'Set category'}{r.description ? <span style={{ color: 'var(--text-secondary)', fontSize: 'var(--fs-xs)' }}>{'  ·  ' + r.description}</span> : ''}
                      {dup && (
                        <span style={{ marginLeft: 6, padding: '1px 7px', borderRadius: 'var(--radius-pill)', background: 'var(--expense-soft)', color: 'var(--expense)', fontSize: 'var(--fs-2xs)', fontWeight: 700 }}>
                          Duplicate?
                        </span>
                      )}
                    </span>
                    <span style={{ fontWeight: 600, fontSize: 'var(--fs-md)', fontVariantNumeric: 'tabular-nums', flexShrink: 0, color: badAmt ? 'var(--text-muted)' : 'var(--text-primary)' }}>{badAmt ? '$?' : money(parseFloat(r.amount))}</span>
                    <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--text-muted)', transform: rowOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
                  </button>
                  {rowOpen && (
                    <div style={{ padding: '2px 12px 14px', display: 'grid', gap: 8 }}>
                      {dup && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '8px 10px', borderRadius: 'var(--radius-sm)', background: 'var(--expense-soft)', fontSize: 'var(--fs-xs)', color: 'var(--text-primary)' }}>
                          <span>
                            Matches logged <b>{dup.date}</b> · {dup.description || dup.category || 'Transaction'} · <b>{money(Math.abs(Number(dup.amount)))}</b>
                          </span>
                          <button type="button" onClick={() => { setRows((prev) => prev.filter((_, idx) => idx !== i)); setExpandedRow(null) }}
                            style={{ background: 'var(--expense)', color: '#fff', border: 'none', borderRadius: 'var(--radius-pill)', padding: '4px 10px', fontSize: 'var(--fs-2xs)', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                            Remove duplicate
                          </button>
                        </div>
                      )}
                      <select value={r.category}
                        onChange={(e) => { const c = cats.find((x) => x.name === e.target.value); updateRow(i, { category: e.target.value, type: c?.type ?? r.type }) }}
                        style={{ ...cell, height: 40, borderColor: r.category ? 'var(--border)' : 'var(--expense)' }}>
                        <option value="">— category —</option>
                        {r.category && !cats.some((c) => c.name === r.category) && <option value={r.category}>{r.category}</option>}
                        <optgroup label="Income">{grouped.income.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</optgroup>
                        <optgroup label="Expense">{grouped.expense.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</optgroup>
                        <optgroup label="Savings">{grouped.savings.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</optgroup>
                      </select>
                      <input type="text" value={r.description} onChange={(e) => updateRow(i, { description: e.target.value })} style={{ ...cell, height: 40 }} placeholder="Note (optional)" />
                      <div style={{ display: 'flex', gap: 7 }}>
                        <div style={{ ...cell, display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0, height: 40, width: 116 }}>
                          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>$</span>
                          <input inputMode="decimal" value={r.amount} onChange={(e) => updateRow(i, { amount: e.target.value.replace(/[^0-9.]/g, '') })}
                            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', textAlign: 'right', fontWeight: 700, fontSize: 'var(--fs-sm)', color: badAmt ? 'var(--expense)' : 'var(--text-primary)', fontFamily: 'inherit' }} placeholder="0.00" />
                        </div>
                        <input type="date" value={r.date} onChange={(e) => updateRow(i, { date: e.target.value })}
                          style={{ ...cell, flex: 1, height: 40, WebkitAppearance: 'none', appearance: 'none', borderColor: isDate(r.date) ? 'var(--border)' : 'var(--expense)' }} />
                      </div>
                      <div style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                        <select value={r.card || ''} onChange={(e) => updateRow(i, { card: e.target.value || undefined })} style={{ ...cell, flex: 1, height: 40 }}>
                          <option value="">No card</option>
                          {cards.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                          {r.card && !cards.some((c) => c.name === r.card) && <option value={r.card}>{r.card}</option>}
                        </select>
                        <button type="button" onClick={() => { setRows((prev) => prev.filter((_, idx) => idx !== i)); setExpandedRow(null) }} aria-label="Delete row" title="Delete row"
                          style={{ flexShrink: 0, width: 40, height: 40, borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'transparent', color: 'var(--expense)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={16} /></button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {invalidCount > 0 && (
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              <b style={{ color: 'var(--text-secondary)', fontWeight: 700 }}>{invalidCount} row{invalidCount !== 1 ? 's' : ''} need a category or amount</b> — kept in a draft, not lost, when you record the rest.
            </div>
          )}
          {importErr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--expense)', fontWeight: 600 }}>{importErr}</div>}

          {validCount > 0 ? (
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-secondary" style={{ flexShrink: 0, justifyContent: 'center', gap: 6 }} disabled={saving || savingDraft} onClick={saveDraft}>
                <Save size={15} /> {savingDraft ? 'Saving…' : draftId ? 'Update draft' : 'Save draft'}
              </button>
              <button type="button" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving || savingDraft} onClick={logBatch}>
                {saving ? 'Logging…' : `Log ${validCount}${invalidCount > 0 ? ` · ${invalidCount} kept` : ''}`}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', gap: 6 }} disabled={saving || savingDraft} onClick={saveDraft}>
              <Save size={15} /> {savingDraft ? 'Saving…' : draftId ? 'Update draft' : 'Save as draft'}
            </button>
          )}
        </>
      )}
    </div>
  )
}
