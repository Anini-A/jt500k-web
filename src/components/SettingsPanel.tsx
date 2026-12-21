'use client'

import { useEffect, useState } from 'react'
import { ChevronDown, Cloud, Download, ExternalLink, Eye, EyeOff, LogOut } from 'lucide-react'
import { useToast } from './Feedback'
import { clearClientCaches, getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { usePrivacy } from '@/lib/privacy'
import { hapticSelect, hapticSuccess, hapticTap } from '@/lib/haptics'
import type { AllocationPhase, AllocationStream } from '@/lib/allocations'

interface Settings {
  name: string
  goalAmount: number
  transactionCount: number
}

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

export default function SettingsPanel() {
  const { hidden, toggle, m } = usePrivacy()
  const [s, setS] = useState<Settings | null>(null)
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const [phase, setPhase] = useState<AllocationPhase>('phase1')
  const [phaseBusy, setPhaseBusy] = useState(false)
  const [streams, setStreams] = useState<AllocationStream[]>([])
  const [streamDrafts, setStreamDrafts] = useState<Record<string, { amount: string; anchor: string }>>({})
  const [payOpen, setPayOpen] = useState(false)
  const [payBusy, setPayBusy] = useState(false)

  const [profile, setProfile] = useState<any>(null)
  const [homeOpen, setHomeOpen] = useState(false)
  const [mortgageDraft, setMortgageDraft] = useState('')
  const [valuationDraft, setValuationDraft] = useState('')
  const { toast, toastNode } = useToast()

  useEffect(() => {
    getJSON('/api/settings').then((d) => {
      if (!d.error) { setS(d); setName(d.name); setGoal(String(d.goalAmount)) }
    }).catch(() => {})

    getJSON('/api/allocations').then((a) => {
      if (!a || a.error) return
      if (a.phase === 'phase1' || a.phase === 'phase2') setPhase(a.phase)
      if (Array.isArray(a.streams)) {
        setStreams(a.streams)
        const drafts: Record<string, { amount: string; anchor: string }> = {}
        for (const st of a.streams as AllocationStream[]) {
          drafts[st.key] = { amount: String(st.default_amount), anchor: st.anchor_date || '' }
        }
        setStreamDrafts(drafts)
      }
    }).catch(() => {})

    getJSON('/api/profile').then((p) => {
      if (!p || p.error) return
      const data = p.data || p
      setProfile(data)
      const home = (data.sections || []).find((sec: any) => sec.id === 'home')
      const mItem = home?.items?.find((it: any) => /mortgage balance/i.test(it.label))
      const vItem = home?.items?.find((it: any) => /valuation|city value/i.test(it.label))
      setMortgageDraft(mItem?.value || '')
      setValuationDraft(vItem?.value || '')
    }).catch(() => {})
  }, [])

  const saveGoal = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true); setSaved(false)
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, goalAmount: parseFloat(goal) }),
      })
      if (res.ok) {
        setSaved(true)
        hapticSuccess()
        setTimeout(() => setSaved(false), 2000)
        window.dispatchEvent(new CustomEvent('allocation-updated'))
      } else {
        toast((await res.json().catch(() => ({}))).error || 'Could not save.')
      }
    } finally { setSaving(false) }
  }

  const switchPhase = async (next: AllocationPhase) => {
    if (next === phase || phaseBusy) return
    hapticSelect()
    setPhaseBusy(true)
    try {
      const res = await fetch('/api/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_phase', phase: next }),
      })
      if (!res.ok) { toast('Could not update plan mode.'); return }
      setPhase(next)
      hapticSuccess()
      toast(next === 'phase2' ? 'Switched to After-Debt Wealth.' : 'Switched to Debt Attack.')
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setPhaseBusy(false) }
  }

  const saveStreams = async () => {
    if (!streams.length) return
    setPayBusy(true)
    try {
      for (const st of streams) {
        const d = streamDrafts[st.key]
        if (!d) continue
        const amount = parseFloat(d.amount)
        if (!(amount >= 0)) continue
        const body: Record<string, unknown> = { action: 'update_stream', key: st.key, default_amount: amount }
        if (st.cadence === 'biweekly' && /^\d{4}-\d{2}-\d{2}$/.test(d.anchor)) {
          body.anchor_date = d.anchor
        }
        const res = await fetch('/api/allocations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) { toast(`Could not update ${st.name}.`); return }
      }
      setStreams((prev) => prev.map((st) => ({
        ...st,
        default_amount: parseFloat(streamDrafts[st.key]?.amount ?? String(st.default_amount)) || st.default_amount,
        anchor_date: st.cadence === 'biweekly' ? (streamDrafts[st.key]?.anchor || st.anchor_date) : st.anchor_date,
      })))
      hapticSuccess()
      toast('Pay schedule updated.')
      window.dispatchEvent(new CustomEvent('allocation-updated'))
    } finally { setPayBusy(false) }
  }

  const saveHomeDetails = async () => {
    if (!profile) return
    const next = JSON.parse(JSON.stringify(profile))
    const home = (next.sections || []).find((sec: any) => sec.id === 'home')
    if (home) {
      const mItem = home.items?.find((it: any) => /mortgage balance/i.test(it.label))
      if (mItem) mItem.value = mortgageDraft
      const vItem = home.items?.find((it: any) => /valuation|city value/i.test(it.label))
      if (vItem) vItem.value = valuationDraft
    }
    const res = await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: next }),
    })
    if (!res.ok) { toast('Could not update home details.'); return }
    setProfile(next)
    hapticSuccess()
    toast('Home details updated.')
    window.dispatchEvent(new CustomEvent('allocation-updated'))
  }

  // Extract lean insurance & estate summary lines (including any open beneficiary reminder)
  const estateSec = (profile?.sections || []).find((sec: any) => sec.id === 'estate')
  const estateDocs = estateSec?.items?.find((it: any) => /^https?:\/\//i.test(String(it.value || '')))
  const homeItems: any[] = (profile?.sections || []).find((sec: any) => sec.id === 'home')?.items || []
  const rateVal = homeItems.find((it) => /rate/i.test(it.label))?.value || ''
  const insuranceItems: any[] = (profile?.sections || []).find((sec: any) => sec.id === 'insurance')?.items || []
  const hasOpenBeneficiary = insuranceItems.some((it) => it.status === 'todo' || it.status === 'doing')

  const streamSubtitle = streams.length
    ? streams.map((st) => `${st.owner === 'Noah' ? 'CCB' : st.owner} ${m(money(st.default_amount))}`).join(' · ')
    : 'Default deposits & biweekly anchor'

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {toastNode}

      {/* Privacy: Hide / Reveal Balances */}
      <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>Hide Balances</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            Mask dollar amounts across the app
          </div>
        </div>
        <button
          type="button"
          className={`vision-pill${hidden ? ' active' : ''}`}
          onClick={() => { hapticTap(); toggle() }}
          style={{ fontSize: 'var(--fs-xs)', padding: '7px 14px', flexShrink: 0 }}
        >
          {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
          {hidden ? 'Hidden' : 'Visible'}
        </button>
      </div>

      {/* Active 2027 Plan Mode */}
      <div className="vision-row" style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Active 2027 Plan</span>
          <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--accent)', fontWeight: 600 }}>
            {phase === 'phase1' ? 'Paying off debt' : 'Growing wealth'}
          </span>
        </div>
        <div className="liquid-seg" style={{ width: '100%' }}>
          <button
            type="button"
            disabled={phaseBusy}
            className={phase === 'phase1' ? 'active' : ''}
            onClick={() => switchPhase('phase1')}
            style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--fs-xs)' }}
          >
            Debt Attack
          </button>
          <button
            type="button"
            disabled={phaseBusy}
            className={phase === 'phase2' ? 'active' : ''}
            onClick={() => switchPhase('phase2')}
            style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--fs-xs)' }}
          >
            TFSAs &amp; HISA
          </button>
        </div>
      </div>

      {/* Pay Schedule & Default Deposits */}
      {streams.length > 0 && (
        <div className="vision-row" style={{ display: 'grid', gap: payOpen ? 10 : 0 }}>
          <button
            type="button"
            onClick={() => setPayOpen((v) => !v)}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left', gap: 8 }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>Pay Schedule &amp; Defaults</div>
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {streamSubtitle}
              </div>
            </div>
            <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--text-muted)', transform: payOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
          </button>

          {payOpen && (
            <div style={{ display: 'grid', gap: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              {streams.map((st) => {
                const draft = streamDrafts[st.key] ?? { amount: String(st.default_amount), anchor: st.anchor_date || '' }
                return (
                  <div key={st.key} style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: st.cadence === 'biweekly' ? '1fr 1fr' : '1fr', gap: 8 }}>
                      <label style={{ display: 'grid', gap: 3 }}>
                        <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)' }}>
                          {st.name} ({st.cadence === 'semi_monthly' ? '2×/mo' : st.cadence === 'biweekly' ? 'biweekly' : 'monthly'})
                        </span>
                        <input
                          className="vision-input privacy-input"
                          type="number"
                          step="0.01"
                          value={draft.amount}
                          onChange={(e) => setStreamDrafts((prev) => ({ ...prev, [st.key]: { ...draft, amount: e.target.value } }))}
                        />
                      </label>
                      {st.cadence === 'biweekly' && (
                        <label style={{ display: 'grid', gap: 3 }}>
                          <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Anchor payday</span>
                          <input
                            className="vision-input"
                            type="date"
                            value={draft.anchor}
                            onChange={(e) => setStreamDrafts((prev) => ({ ...prev, [st.key]: { ...draft, anchor: e.target.value } }))}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )
              })}
              <button className="vision-cta" type="button" disabled={payBusy} onClick={saveStreams} style={{ padding: '9px 14px', fontSize: 'var(--fs-xs)' }}>
                {payBusy ? 'Saving…' : 'Save Pay Schedule'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Goal */}
      <form onSubmit={saveGoal} className="vision-row" style={{ display: 'grid', gap: 10 }}>
        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Goal</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="vision-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Household name" />
          <input className="vision-input privacy-input" type="number" step="1000" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="500000" />
        </div>
        <button className="vision-cta" type="submit" disabled={saving} style={{ padding: '10px 16px', fontSize: 'var(--fs-xs)' }}>
          {saving ? 'Saving…' : saved ? 'Saved ✓' : 'Save Goal'}
        </button>
      </form>

      {/* Lean Home, Insurance & Estate */}
      <div className="vision-row" style={{ display: 'grid', gap: homeOpen ? 10 : 0 }}>
        <button
          type="button"
          onClick={() => setHomeOpen((v) => !v)}
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
        >
          <div>
            <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>Home, Insurance &amp; Estate</div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Mortgage, valuation &amp; policy essentials</div>
          </div>
          <ChevronDown size={15} style={{ color: 'var(--text-muted)', transform: homeOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
        </button>

        {homeOpen && (
          <div style={{ display: 'grid', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Mortgage balance</span>
              <input className="vision-input privacy-input" value={mortgageDraft} onChange={(e) => setMortgageDraft(e.target.value)} placeholder="$275,025.40" />
            </label>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>City / home valuation</span>
              <input className="vision-input privacy-input" value={valuationDraft} onChange={(e) => setValuationDraft(e.target.value)} placeholder="$269,000" />
            </label>
            {rateVal && (
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Rate: {rateVal}</div>
            )}
            <button className="vision-cta" type="button" onClick={saveHomeDetails} style={{ padding: '9px 14px', fontSize: 'var(--fs-xs)' }}>
              Save Home Details
            </button>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', paddingTop: 6, borderTop: '1px solid var(--border)', display: 'grid', gap: 3 }}>
              <span>PolicyMe Jean: $375K term (#1219521)</span>
              <span>PolicyMe Henriette: $375K term (#1219519)</span>
              <span>Workplace IA: #27643</span>
              {hasOpenBeneficiary && (
                <span style={{ color: 'var(--warning-ink)', fontWeight: 600, marginTop: 2 }}>
                  Note: Workplace life beneficiary form still pending update.
                </span>
              )}
            </div>
            {estateDocs?.value && (
              <a
                href={estateDocs.value}
                target="_blank"
                rel="noopener noreferrer"
                className="vision-pill"
                style={{ fontSize: 'var(--fs-xs)', justifySelf: 'start', textDecoration: 'none' }}
              >
                Estate Docs (Drive) <ExternalLink size={12} />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Backup */}
      <BackupSection count={s?.transactionCount} />

      {/* Sign out */}
      <button
        className="vision-pill"
        style={{ width: '100%', padding: '12px 16px', fontSize: 'var(--fs-sm)' }}
        onClick={async () => {
          await fetch('/api/auth', { method: 'DELETE' })
          clearClientCaches()
          window.location.href = '/login'
        }}
      >
        <LogOut size={15} /> Sign out
      </button>
    </div>
  )
}

function BackupSection({ count }: { count?: number }) {
  const [busy, setBusy] = useState(false)
  const [drive, setDrive] = useState<'idle' | 'busy'>('idle')
  const [msg, setMsg] = useState('')

  const download = async () => {
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/export', { cache: 'no-store' })
      const data = await res.json()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `jt500k-backup-${today()}.json`
      document.body.appendChild(a); a.click(); a.remove()
      URL.revokeObjectURL(url)
      setMsg('Downloaded backup.')
    } finally { setBusy(false) }
  }

  const toDrive = async () => {
    setDrive('busy'); setMsg('')
    try {
      const res = await fetch('/api/backup-now', { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      setMsg(res.ok ? `Saved to Drive${d.file ? ` (${d.file})` : ''}` : `Failed: ${d.error || 'error'}`)
    } catch {
      setMsg('Could not reach backup script.')
    } finally { setDrive('idle') }
  }

  return (
    <div className="vision-row" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Backup</span>
        {count != null && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{count.toLocaleString()} records</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button className="vision-pill" onClick={download} disabled={busy} style={{ fontSize: 'var(--fs-xs)' }}>
          <Download size={14} /> {busy ? 'Saving…' : 'Download'}
        </button>
        <button className="vision-pill" onClick={toDrive} disabled={drive === 'busy'} style={{ fontSize: 'var(--fs-xs)' }}>
          <Cloud size={14} /> {drive === 'busy' ? 'Sending…' : 'To Drive'}
        </button>
      </div>
      {msg && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{msg}</div>}
    </div>
  )
}
