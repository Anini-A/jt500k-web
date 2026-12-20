'use client'

import { useCallback, useEffect, useState } from 'react'
import { Pencil, ShieldCheck } from 'lucide-react'
import { ownerTint } from '@/lib/lanes'
import { getJSON } from '@/lib/fresh'
import { today } from '@/lib/date'
import { useToast } from './Feedback'

interface CesgInfo {
  target: number
  maxGrant: number
  estimatedGrant: number
  toMaxGrant: number
}

interface RespLifetime {
  lifetime_limit: number
  career_matched_target: number
  max_unmatched_cushion: number
  lifetime_contributed: number
  lifetime_remaining: number
  matched_room_to_date: number
  unmatched_used: number
  unmatched_remaining: number
  dial_back_year: number | null
  pct_of_lifetime: number
  pct_of_cushion: number
}

interface RoomSlot {
  owner: string
  account_type: 'TFSA' | 'RRSP' | 'RESP'
  autoCategory: string | null
  autoContributed: number
  manualContributed: number | null
  contributed: number
  available_room: number
  remaining: number
  pct: number
  hasGroupTfsa: boolean
  cesg: CesgInfo | null
  lifetime?: RespLifetime | null
  notes: string | null
}

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

const inp: React.CSSProperties = {
  height: 36,
  padding: '0 9px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--border)',
  background: 'var(--surface-1)',
  color: 'var(--text-primary)',
  fontSize: 'var(--fs-sm)',
  width: '100%',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
}

export default function RegisteredRoomCard({ person }: { person: string }) {
  const curYear = Number(today().slice(0, 4))
  const [year, setYear] = useState(Math.max(curYear, 2027))
  const [slots, setSlots] = useState<RoomSlot[]>([])
  const [loading, setLoading] = useState(true)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [roomDraft, setRoomDraft] = useState('')
  const [contribDraft, setContribDraft] = useState('')
  const [notesDraft, setNotesDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const { toast, toastNode } = useToast()

  const load = useCallback(async () => {
    const d = await getJSON(`/api/registered-room?year=${year}`).catch(() => null)
    if (d && !d.error) setSlots(d.slots || [])
    setLoading(false)
  }, [year])

  useEffect(() => {
    load()
    window.addEventListener('transaction-added', load)
    window.addEventListener('allocation-updated', load)
    return () => {
      window.removeEventListener('transaction-added', load)
      window.removeEventListener('allocation-updated', load)
    }
  }, [load])

  const startEdit = (s: RoomSlot) => {
    setEditingKey(`${s.owner}:${s.account_type}`)
    setRoomDraft(s.available_room > 0 ? String(s.available_room) : '')
    setContribDraft(s.manualContributed != null ? String(s.manualContributed) : '')
    setNotesDraft(s.notes || '')
  }

  const save = async (s: RoomSlot) => {
    setBusy(true)
    try {
      const res = await fetch('/api/registered-room', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year,
          owner: s.owner,
          account_type: s.account_type,
          available_room: parseFloat(roomDraft) || 0,
          manual_contributed: contribDraft.trim() === '' ? null : parseFloat(contribDraft),
          notes: notesDraft.trim() || null,
        }),
      })
      if (!res.ok) {
        toast((await res.json().catch(() => ({}))).error || 'Could not save room.')
        return
      }
      setEditingKey(null)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const visible = person === 'Household' ? slots : slots.filter((s) => s.owner === person)
  if (!loading && visible.length === 0) return null

  return (
    <div className="card" style={{ marginTop: 16 }}>
      {toastNode}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
        <span className="hdr-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} /> Contribution Room &amp; CESG
        </span>
        <div style={{ display: 'inline-flex', gap: 2, background: 'var(--kpi-bg)', borderRadius: 'var(--radius-pill)', padding: 3, border: '1px solid var(--border)' }}>
          {[2026, 2027].map((y) => (
            <button key={y} onClick={() => { setYear(y); setEditingKey(null) }}
              style={{
                padding: '3px 10px',
                borderRadius: 'var(--radius-pill)',
                border: 'none',
                cursor: 'pointer',
                fontSize: 'var(--fs-xs)',
                fontWeight: 600,
                fontFamily: 'inherit',
                background: year === y ? 'var(--surface-1)' : 'transparent',
                color: year === y ? 'var(--text-primary)' : 'var(--text-muted)',
              }}>
              {y}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="skel skel-row" />
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {visible.map((s) => {
            const key = `${s.owner}:${s.account_type}`
            const ot = ownerTint(s.owner)
            const over = s.available_room > 0 && s.contributed > s.available_room
            const near = s.available_room > 0 && !over && s.pct >= 90
            const barPct = s.available_room > 0 ? Math.min(100, s.pct) : 0
            const barColor = over ? 'var(--expense)' : near ? '#d97706' : 'linear-gradient(90deg, var(--savings), var(--income))'
            const isEditing = editingKey === key

            return (
              <div key={key} style={{ padding: '10px 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                    <span style={{ background: ot.bg, color: ot.fg, padding: '2px 8px', borderRadius: 'var(--radius-pill)', fontSize: 'var(--fs-2xs)', fontWeight: 700 }}>{s.owner}</span>
                    <span style={{ fontWeight: 700, fontSize: 'var(--fs-base)' }}>{s.account_type}</span>
                    {s.hasGroupTfsa && (
                      <span title="Include payroll Group TFSA contributions in your CRA room total."
                        style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-pill)', padding: '1px 7px' }}>
                        incl. Group TFSA
                      </span>
                    )}
                    <button onClick={() => (isEditing ? setEditingKey(null) : startEdit(s))} aria-label={`Edit ${s.owner} ${s.account_type}`}
                      style={{ background: 'none', border: 'none', padding: 3, cursor: 'pointer', color: 'var(--text-muted)', display: 'inline-flex', opacity: 0.75 }}>
                      <Pencil size={12} />
                    </button>
                  </div>
                  <div style={{ fontSize: 'var(--fs-sm)', fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                    <b style={{ color: over ? 'var(--expense)' : 'var(--text-primary)' }}>{money(s.contributed)}</b>
                    <span style={{ color: 'var(--text-muted)' }}> / {s.available_room > 0 ? money(s.available_room) : 'set room'}</span>
                  </div>
                </div>

                {s.available_room > 0 && (
                  <div style={{ height: 6, borderRadius: 'var(--radius-pill)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', overflow: 'hidden', marginTop: 7 }}>
                    <div style={{ width: `${barPct}%`, height: '100%', borderRadius: 'var(--radius-pill)', background: barColor, transition: 'width .4s ease' }} />
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginTop: 5, fontSize: 'var(--fs-2xs)', color: over ? 'var(--expense)' : near ? '#d97706' : 'var(--text-muted)' }}>
                  <span>
                    {s.available_room > 0
                      ? (over ? `Over by ${money(-s.remaining)} — check CRA My Account` : `${money(s.remaining)} room left (${Math.round(s.pct)}%)`)
                      : (s.autoCategory ? `Auto-tracked from ${s.autoCategory} · tap pencil to set ${year} CRA room` : `Tap pencil to set ${year} CRA room & contributed`)}
                  </span>
                  {s.manualContributed != null && s.autoCategory && (
                    <span style={{ color: 'var(--text-muted)' }}>manual override (app logs {money(s.autoContributed)})</span>
                  )}
                </div>

                {s.cesg && (
                  <div style={{ marginTop: 6, padding: '7px 10px', borderRadius: 'var(--radius-sm)', background: s.cesg.toMaxGrant === 0 ? 'var(--income-soft)' : 'var(--kpi-bg)', fontSize: 'var(--fs-2xs)', color: s.cesg.toMaxGrant === 0 ? 'var(--income-ink)' : 'var(--text-secondary)' }}>
                    {s.cesg.toMaxGrant === 0
                      ? `✓ Full ${money(s.cesg.maxGrant)} CESG grant unlocked for ${year}`
                      : `CESG 20% match: ${money(s.cesg.estimatedGrant)} / ${money(s.cesg.maxGrant)} — ${money(s.cesg.toMaxGrant)} more to max`}
                  </div>
                )}

                {s.lifetime && (
                  <div className="liquid-well" style={{ marginTop: 8, padding: '10px 12px', display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--fs-2xs)', gap: 8 }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        Option B · $50K Lifetime RESP Cap
                      </span>
                      <span style={{ fontWeight: 700, color: 'var(--savings-ink)' }}>
                        {money(s.lifetime.lifetime_contributed)} / {money(s.lifetime.lifetime_limit)}
                      </span>
                    </div>
                    <div style={{ height: 6, borderRadius: 'var(--radius-pill)', background: 'var(--seg-track)', overflow: 'hidden' }}>
                      <div style={{ width: `${s.lifetime.pct_of_lifetime}%`, height: '100%', borderRadius: 'var(--radius-pill)', background: 'linear-gradient(90deg, var(--accent), var(--savings))' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', flexWrap: 'wrap', gap: 4 }}>
                      <span>
                        Unmatched cushion: <b style={{ color: s.lifetime.unmatched_remaining < 3000 ? 'var(--warning-ink)' : 'var(--text-secondary)' }}>{money(s.lifetime.unmatched_used)}</b> / {money(s.lifetime.max_unmatched_cushion)}
                      </span>
                      {s.lifetime.dial_back_year && (
                        <span style={{ color: 'var(--warning-ink)', fontWeight: 600 }}>
                          Dial back to $208.33/mo by {s.lifetime.dial_back_year}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {isEditing && (
                  <div style={{ marginTop: 10, padding: 10, borderRadius: 'var(--radius-sm)', background: 'var(--kpi-bg)', border: '1px solid var(--border)', display: 'grid', gap: 8 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                      <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">{year} room ($)</span>
                        <input style={inp} type="number" step="100" value={roomDraft} onChange={(e) => setRoomDraft(e.target.value)} placeholder="From CRA" /></label>
                      <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Contributed override</span>
                        <input style={inp} type="number" step="50" value={contribDraft} onChange={(e) => setContribDraft(e.target.value)}
                          placeholder={s.autoCategory ? `Auto: ${s.autoContributed}` : '0'} /></label>
                    </div>
                    <label style={{ display: 'grid', gap: 3 }}><span className="stat-label">Notes (optional)</span>
                      <input style={inp} value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} placeholder="e.g. incl. payroll match" /></label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className="btn btn-primary" disabled={busy} onClick={() => save(s)} style={{ padding: '6px 14px', fontSize: 'var(--fs-xs)' }}>Save</button>
                      <button className="btn btn-secondary" disabled={busy} onClick={() => setEditingKey(null)} style={{ padding: '6px 14px', fontSize: 'var(--fs-xs)' }}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
