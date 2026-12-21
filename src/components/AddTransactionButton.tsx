'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ClipboardPaste, PencilLine, Plus, Repeat, RotateCcw, X } from 'lucide-react'
import IconPill from './IconPill'
import { useLockScroll } from '@/lib/lockScroll'
import { cachedValue, getJSON } from '@/lib/fresh'
import { QuickTab } from './add-transaction/QuickTab'
import { ImportTab } from './add-transaction/ImportTab'
import { RecurringTab } from './add-transaction/RecurringTab'
import type { Category, ConfirmDeleteTarget, DebtOption } from './add-transaction/types'

// Header "Add Transaction" pill that opens a modal. Works on any page.
// trigger=false → headless (no button), opens only via the 'open-add-import' / 'open-add-transaction' events.
export default function AddTransactionButton({ trigger = true }: { trigger?: boolean }) {
  const [open, setOpen] = useState(false)
  useLockScroll(open) // the page behind a sheet stays put
  const [mode, setMode] = useState<'single' | 'batch' | 'recurring'>('single')
  const [saving, setSaving] = useState(false)
  const [resetSeq, setResetSeq] = useState(0)
  // Seed from the last good response so the pickers are never empty on a cold/offline open.
  const [cats, setCats] = useState<Category[]>(() => cachedValue<Category[]>('/api/categories') ?? [])
  const [debts, setDebts] = useState<DebtOption[]>([])
  const [flash, setFlash] = useState('')
  const [confirmDel, setConfirmDel] = useState<ConfirmDeleteTarget | null>(null)

  const openDebts = (keep?: string) => debts.filter((d) => (d.remaining ?? 1) > 0 || d.name === keep)
  const debtPaidOff = (name?: string | null) => !!name && debts.some((d) => d.name === name && (d.remaining ?? 1) <= 0)

  // Refresh on every open so a failed fetch never leaves pickers blank for the session.
  useEffect(() => {
    if (!open) return
    getJSON('/api/categories').then((d) => Array.isArray(d) && d.length && setCats(d)).catch(() => {})
    getJSON('/api/debts').then((d) => Array.isArray(d) && setDebts(d)).catch(() => {})
  }, [open])

  // Headless instance responds to app-wide open events (Home "To log" card, long-press shortcut).
  useEffect(() => {
    if (trigger) return
    const openImport = () => { setMode('batch'); setOpen(true) }
    const openAdd = () => { setMode('single'); setOpen(true) }
    window.addEventListener('open-add-import', openImport)
    window.addEventListener('open-add-transaction', openAdd)
    return () => {
      window.removeEventListener('open-add-import', openImport)
      window.removeEventListener('open-add-transaction', openAdd)
    }
  }, [trigger])

  const close = () => {
    setOpen(false)
    setMode('single')
    setConfirmDel(null)
    setResetSeq((s) => s + 1)
  }

  const resetAll = () => setResetSeq((s) => s + 1)
  const showFlash = (m: string) => { setFlash(m); setTimeout(() => setFlash(''), 1800) }

  const doConfirmDel = async () => {
    if (!confirmDel) return
    const run = confirmDel.onConfirm
    setConfirmDel(null)
    await run()
  }

  return (
    <>
      {trigger && <IconPill icon={<Plus />} label="Add transaction" onClick={() => setOpen(true)} />}

      {open && createPortal(
        <div className="modal-backdrop" onClick={close}>
          <div className="modal-card modal-tall glass" style={{ width: 'min(820px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', display: 'flex', alignItems: 'center', gap: 8 }}><Plus size={18} /> Add Transaction</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button type="button" onClick={resetAll} title="Reset this card" aria-label="Reset"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 34, padding: '0 14px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border)', background: 'var(--surface-1)', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit' }}>
                    <RotateCcw size={14} /> Reset
                  </button>
                  <button type="button" className="modal-x" onClick={close} title="Close" aria-label="Close"><X size={17} /></button>
                </div>
              </div>
              <div className="liquid-seg" style={{ width: '100%', marginTop: 12 }}>
                <button type="button" className={mode === 'single' ? 'active' : ''} style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--fs-xs)' }} onClick={() => setMode('single')}>
                  <PencilLine size={13} /> Quick
                </button>
                <button type="button" className={mode === 'batch' ? 'active' : ''} style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--fs-xs)' }} onClick={() => setMode('batch')}>
                  <ClipboardPaste size={13} /> Card Drafts
                </button>
                <button type="button" className={mode === 'recurring' ? 'active' : ''} style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--fs-xs)' }} onClick={() => setMode('recurring')}>
                  <Repeat size={13} /> Recurring
                </button>
              </div>
            </div>

            {mode === 'single' && (
              <div className="modal-scroll-body">
                <QuickTab
                  cats={cats}
                  debts={debts}
                  openDebts={openDebts}
                  saving={saving}
                  setSaving={setSaving}
                  onClose={close}
                  resetSeq={resetSeq}
                />
              </div>
            )}

            {mode === 'batch' && (
              <div className="modal-scroll-body" style={{ display: 'flex', flexDirection: 'column' }}>
                <ImportTab
                  cats={cats}
                  saving={saving}
                  setSaving={setSaving}
                  onClose={close}
                  showFlash={showFlash}
                  onRequestDelete={setConfirmDel}
                  resetSeq={resetSeq}
                />
              </div>
            )}

            {mode === 'recurring' && (
              <div className="modal-scroll-body">
                <RecurringTab
                  cats={cats}
                  debts={debts}
                  openDebts={openDebts}
                  debtPaidOff={debtPaidOff}
                  saving={saving}
                  setSaving={setSaving}
                  onClose={close}
                  onRequestDelete={setConfirmDel}
                  resetSeq={resetSeq}
                />
              </div>
            )}

            {confirmDel && (
              <div onClick={() => setConfirmDel(null)} style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)', borderRadius: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, zIndex: 10 }}>
                <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--surface-1)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: 18, width: '100%', maxWidth: 320, boxShadow: '0 12px 34px rgba(0,0,0,0.35)' }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Delete {confirmDel.name || 'this'}?</div>
                  <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', marginBottom: 14 }}>This can’t be undone.</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setConfirmDel(null)}>Cancel</button>
                    <button className="btn" style={{ flex: 1, justifyContent: 'center', background: 'var(--expense)', color: '#fff', border: 'none' }} onClick={doConfirmDel}>Delete</button>
                  </div>
                </div>
              </div>
            )}

            {flash && (
              <div style={{ position: 'absolute', left: '50%', bottom: 18, transform: 'translateX(-50%)', background: 'var(--text-primary)', color: 'var(--surface-1)', padding: '9px 18px', borderRadius: 'var(--radius-pill)', fontSize: 'var(--fs-sm)', fontWeight: 600, boxShadow: '0 6px 18px rgba(0,0,0,0.28)', zIndex: 11, whiteSpace: 'nowrap' }}>✓ {flash}</div>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
