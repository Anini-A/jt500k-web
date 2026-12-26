'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell, BellOff, ChevronDown, ChevronRight, Cloud, Download, ExternalLink, Eye, EyeOff, LogOut, RotateCw, Sparkles } from 'lucide-react'
import { TILT_KEY, enableTilt, disableTilt } from './GlassTilt'
import { useToast } from './Feedback'
import { clearClientCaches, getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { usePrivacy } from '@/lib/privacy'
import { hapticSelect, hapticSuccess, hapticTap } from '@/lib/haptics'
import { emitMoment } from '@/lib/moments'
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
  const router = useRouter()
  const [syncing, setSyncing] = useState(false)
  const syncNow = async () => {
    if (syncing) return
    setSyncing(true)
    hapticTap()
    try {
      await fetch('/api/holdings/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ today: today() }),
      }).catch(() => null)
      window.dispatchEvent(new CustomEvent('allocation-updated'))
      window.dispatchEvent(new CustomEvent('transaction-added'))
      window.dispatchEvent(new CustomEvent('app-refresh'))
      router.refresh()
      hapticSuccess()
      emitMoment({ kind: 'encourage', title: 'Synced', body: 'Latest balances, allocations & live prices refreshed.' })
    } finally {
      setSyncing(false)
    }
  }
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
  const [goalOpen, setGoalOpen] = useState(false)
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
    <div style={{ display: 'grid', gap: 22 }}>
      {toastNode}

      {/* Everyday — the two things used most */}
      <section className="settings-group">
        <div className="settings-group-label">Everyday</div>
        <div className="settings-group-body">
          <button type="button" className="vision-row settings-row" disabled={syncing} onClick={syncNow}>
            <span className="settings-icon" style={{ background: '#0a84ff' }}>
              <RotateCw size={16} style={{ animation: syncing ? 'spin 0.8s linear infinite' : 'none' }} />
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="settings-row-title">{syncing ? 'Syncing…' : 'Sync now'}</div>
              <div className="settings-row-sub">Balances &amp; live prices</div>
            </div>
            <ChevronRight size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          </button>
          <div className="vision-row settings-row" style={{ cursor: 'default' }}>
            <span className="settings-icon" style={{ background: '#5e5ce6' }}>{hidden ? <EyeOff size={16} /> : <Eye size={16} />}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="settings-row-title">Hide balances</div>
              <div className="settings-row-sub">Blur dollar amounts across the app</div>
            </div>
            <button type="button" role="switch" aria-checked={hidden} aria-label="Hide balances" className={`ios-switch${hidden ? ' on' : ''}`} onClick={() => { hapticTap(); toggle() }} />
          </div>
        </div>
      </section>

      {/* 2027 plan */}
      <section className="settings-group">
        <div className="settings-group-label">2027 plan</div>
        <div className="settings-group-body">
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

      {/* Goal (collapsed: set once, rarely changed) */}
      <div className="vision-row" style={{ display: 'grid', gap: goalOpen ? 10 : 0 }}>
        <button type="button" className="settings-row" onClick={() => setGoalOpen((v) => !v)} style={{ background: 'none', padding: 0 }}>
          <div style={{ minWidth: 0 }}>
            <div className="settings-row-title">Goal</div>
            <div className="settings-row-sub">{name || 'Household'} · {m(money(Number(goal) || 0))}</div>
          </div>
          <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--text-muted)', transform: goalOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
        </button>
        {goalOpen && (
          <form onSubmit={saveGoal} style={{ display: 'grid', gap: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input className="vision-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Household name" />
              <input className="vision-input privacy-input" type="number" step="1000" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="500000" />
            </div>
            <button className="vision-cta" type="submit" disabled={saving} style={{ padding: '10px 16px', fontSize: 'var(--fs-xs)' }}>
              {saving ? 'Saving…' : saved ? 'Saved ✓' : 'Save Goal'}
            </button>
          </form>
        )}
      </div>
        </div>
      </section>

      {/* Household */}
      <section className="settings-group">
        <div className="settings-group-label">Household</div>
        <div className="settings-group-body">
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

        </div>
      </section>

      {/* App */}
      <section className="settings-group">
        <div className="settings-group-label">App</div>
        <div className="settings-group-body">
          <PushNotificationRow toast={toast} />
          <TiltToggle />
          <BackupSection count={s?.transactionCount} />
        </div>
      </section>

      <button
        type="button"
        className="settings-signout"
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

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function PushNotificationRow({ toast }: { toast: (msg: string) => void }) {
  const [supported, setSupported] = useState(true)
  const [configured, setConfigured] = useState(false)
  const [publicKey, setPublicKey] = useState<string | null>(null)
  const [deviceCount, setDeviceCount] = useState(0)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      const hasPush = typeof window !== 'undefined'
        && 'serviceWorker' in navigator
        && 'PushManager' in window
        && 'Notification' in window
      if (active) setSupported(hasPush)

      try {
        const cfg = await getJSON('/api/push')
        if (active && cfg && !cfg.error) {
          setConfigured(!!cfg.configured)
          setPublicKey(cfg.publicKey || null)
          setDeviceCount(Number(cfg.deviceCount) || 0)
        }
      } catch { /* ignore */ }

      if (hasPush) {
        try {
          const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
          const sub = await reg.pushManager.getSubscription()
          if (active && sub) setEndpoint(sub.endpoint)
        } catch { /* ignore registration error */ }
      }
      if (active) setReady(true)
    })()
    return () => { active = false }
  }, [])

  const enable = async () => {
    if (!publicKey || busy) return
    setBusy(true)
    try {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') {
        toast('Notifications blocked — allow in iPhone Settings → Notifications.')
        return
      }
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      })
      const json = sub.toJSON()
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
      const deviceLabel = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : 'Browser'
      const res = await fetch('/api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'subscribe',
          endpoint: json.endpoint,
          keys: json.keys,
          deviceLabel,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { toast(d.error || 'Could not enable push notifications.'); return }
      setEndpoint(sub.endpoint)
      if (d.deviceCount != null) setDeviceCount(Number(d.deviceCount))
      hapticSuccess()
      toast('Payday notifications enabled!')
    } catch (e: any) {
      toast(e?.message || 'Could not enable push notifications.')
    } finally {
      setBusy(false)
    }
  }

  const sendTest = async () => {
    if (!endpoint || busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test', endpoint }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { toast(d.error || 'Could not send test alert.'); return }
      hapticSuccess()
      toast('Test notification sent!')
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    if (!endpoint || busy) return
    setBusy(true)
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js')
      const sub = await reg?.pushManager.getSubscription()
      const ep = sub?.endpoint || endpoint
      if (sub) await sub.unsubscribe().catch(() => {})
      const res = await fetch('/api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unsubscribe', endpoint: ep }),
      })
      const d = await res.json().catch(() => ({}))
      setEndpoint(null)
      if (d.deviceCount != null) setDeviceCount(Number(d.deviceCount))
      toast('Payday notifications turned off on this device.')
    } finally {
      setBusy(false)
    }
  }

  const subtitle = !ready
    ? 'Checking device support…'
    : !supported
      ? 'Open Journey 500K from your Home Screen icon to enable iPhone push'
      : !configured
        ? 'Server push keys not configured yet'
        : endpoint
          ? `8:00 AM payday alerts · ${deviceCount} phone${deviceCount === 1 ? '' : 's'} connected`
          : 'Free 8:00 AM alerts on payday mornings'

  return (
    <div className="vision-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>Payday Push</div>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', lineHeight: 1.35 }}>
          {subtitle}
        </div>
      </div>
      {ready && supported && configured && (
        endpoint ? (
          <div style={{ display: 'inline-flex', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="vision-pill active"
              disabled={busy}
              onClick={sendTest}
              style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}
            >
              <Bell size={13} /> Test
            </button>
            <button
              type="button"
              className="vision-pill"
              disabled={busy}
              onClick={disable}
              style={{ fontSize: 'var(--fs-xs)', padding: '6px 12px' }}
            >
              <BellOff size={13} /> Off
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="vision-pill"
            disabled={busy}
            onClick={enable}
            style={{ fontSize: 'var(--fs-xs)', padding: '7px 14px', flexShrink: 0 }}
          >
            <Bell size={14} /> {busy ? 'Enabling…' : 'Enable'}
          </button>
        )
      )}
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

function TiltToggle() {
  const [on, setOn] = useState(false)
  const [msg, setMsg] = useState('')
  const [supported, setSupported] = useState(true)
  useEffect(() => {
    setOn(localStorage.getItem(TILT_KEY) === '1')
    setSupported('DeviceOrientationEvent' in window)
  }, [])
  if (!supported) return null
  return (
    <div className="vision-row settings-row" style={{ cursor: 'default' }}>
      <span className="settings-icon" style={{ background: '#ff9f0a' }}><Sparkles size={16} /></span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="settings-row-title">Glass reflections</div>
        <div className="settings-row-sub">{msg || 'Highlights move as you tilt the phone'}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Glass reflections"
        className={`ios-switch${on ? ' on' : ''}`}
        onClick={async () => {
          if (on) { disableTilt(); setOn(false); setMsg(''); return }
          const ok = await enableTilt()
          setOn(ok); setMsg(ok ? '' : 'Motion access was not allowed')
        }}
      />
    </div>
  )
}
