'use client'

import { useEffect, useState } from 'react'
import { LogOut, Download, Cloud, ChevronDown, ExternalLink } from 'lucide-react'
import { useToast } from './Feedback'
import { clearClientCaches, getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'

interface Settings {
  name: string
  goalAmount: number
  transactionCount: number
}

export default function SettingsPanel() {
  const [s, setS] = useState<Settings | null>(null)
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [profile, setProfile] = useState<any>(null)
  const [homeOpen, setHomeOpen] = useState(false)
  const [mortgageDraft, setMortgageDraft] = useState('')
  const [valuationDraft, setValuationDraft] = useState('')
  const { toast, toastNode } = useToast()

  useEffect(() => {
    getJSON('/api/settings').then((d) => {
      if (!d.error) { setS(d); setName(d.name); setGoal(String(d.goalAmount)) }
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
        setTimeout(() => setSaved(false), 2000)
        window.dispatchEvent(new CustomEvent('allocation-updated'))
      } else {
        toast((await res.json().catch(() => ({}))).error || 'Could not save.')
      }
    } finally { setSaving(false) }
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
    toast('Home details updated.')
    window.dispatchEvent(new CustomEvent('allocation-updated'))
  }

  // Extract lean insurance & estate summary lines
  const estateDocs = (profile?.sections || [])
    .find((sec: any) => sec.id === 'estate')?.items?.find((it: any) => /^https?:\/\//i.test(String(it.value || '')))
  const homeItems: any[] = (profile?.sections || []).find((sec: any) => sec.id === 'home')?.items || []
  const rateVal = homeItems.find((it) => /rate/i.test(it.label))?.value || ''

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {toastNode}

      {/* Goal */}
      <form onSubmit={saveGoal} className="vision-row" style={{ display: 'grid', gap: 10 }}>
        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>Goal</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="vision-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Household name" />
          <input className="vision-input" type="number" step="1000" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="500000" />
        </div>
        <button className="vision-cta" type="submit" disabled={saving} style={{ padding: '10px 16px', fontSize: 'var(--fs-xs)' }}>
          {saving ? 'Saving…' : saved ? 'Saved ✓' : 'Save Goal'}
        </button>
      </form>

      {/* Lean Home, Insurance & Estate (replaces old full Household tab) */}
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
              <input className="vision-input" value={mortgageDraft} onChange={(e) => setMortgageDraft(e.target.value)} placeholder="$275,025.40" />
            </label>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>City / home valuation</span>
              <input className="vision-input" value={valuationDraft} onChange={(e) => setValuationDraft(e.target.value)} placeholder="$269,000" />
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
