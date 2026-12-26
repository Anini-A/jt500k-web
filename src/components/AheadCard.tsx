'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarClock, ChevronDown, Lightbulb, PartyPopper, Sparkles, X } from 'lucide-react'
import { hapticSelect, hapticTap } from '@/lib/haptics'
import { usePrivacy } from '@/lib/privacy'
import { monthLongLabel, shortDateLabel, type AllocationPhase } from '@/lib/allocations'
import type { LookAhead, Move } from '@/lib/foresight'

/* ─────────────────────────────────────────────────────────────────────────────
   Ahead — the engine looking forward: the next payday and where every dollar of
   it goes, the paydays after it, bills about to fall due, and the debt-free date
   (with how much it just moved). Below it, the next moves worth making.
   ───────────────────────────────────────────────────────────────────────────── */

const money0 = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`
const SEEN_KEY = 'jt500k_debtfree_seen_v1'
const DISMISSED_KEY = 'jt500k_moves_dismissed_v1'

function inDays(n: number) {
  if (n <= 0) return 'today'
  if (n === 1) return 'tomorrow'
  return `in ${n} days`
}

/** Remembers the last debt-free date seen, so a change can be shown as "9 days sooner". */
function useDebtFreeDelta(date: string | null): string | null {
  const [delta, setDelta] = useState<string | null>(null)
  useEffect(() => {
    if (!date) return
    try {
      const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || 'null') as { date: string; prev?: string; at?: number } | null
      let rec = raw
      if (!raw) rec = { date }
      else if (raw.date !== date) rec = { date, prev: raw.date, at: Date.now() }
      localStorage.setItem(SEEN_KEY, JSON.stringify(rec))
      if (rec?.prev && rec.at && Date.now() - rec.at < 14 * 86400000) {
        const days = Math.round((Date.parse(rec.prev) - Date.parse(date)) / 86400000)
        if (days !== 0) setDelta(`${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days > 0 ? 'sooner' : 'later'}`)
      }
    } catch { /* storage unavailable */ }
  }, [date])
  return delta
}

export function useDismissedMoves() {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  useEffect(() => {
    try { setDismissed(new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]'))) } catch { /* ignore */ }
  }, [])
  const dismiss = (id: string) => {
    setDismissed((prev) => {
      const next = new Set(prev)
      next.add(id)
      try { localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-200))) } catch { /* ignore */ }
      return next
    })
  }
  return { dismissed, dismiss }
}

export default function AheadCard({
  ahead,
  phase,
  debtFreeMonth,
  debtFreeDate,
}: {
  ahead: LookAhead
  phase: AllocationPhase
  debtFreeMonth: string | null
  debtFreeDate: string | null
}) {
  const { m } = usePrivacy()
  const [billsOpen, setBillsOpen] = useState(false)
  const delta = useDebtFreeDelta(phase === 'phase1' ? debtFreeDate : null)
  const [next, ...later] = ahead.paydays
  const goalWord = phase === 'phase1' ? 'debt' : 'savings'

  const parts = useMemo(() => {
    if (!next) return []
    return [
      { key: 'bills', label: 'Bills', amt: next.bills },
      { key: 'living', label: 'Living', amt: next.living },
      { key: 'saving', label: 'Saving', amt: next.saving },
      { key: 'debt', label: 'Debt', amt: next.to_debt },
    ].filter((p) => p.amt > 0.009)
  }, [next])

  if (!next) return null
  const billsTotal = ahead.bills_soon.reduce((s, b) => s + b.amount, 0)

  return (
    <section className="ahead-card">
      <div className="ahead-head">
        <span className="ahead-kicker"><CalendarClock size={14} /> Ahead</span>
        {phase === 'phase1' && debtFreeMonth ? (
          <span className="ahead-goal">
            Debt-free {monthLongLabel(debtFreeMonth)}
            {delta && <em className={delta.endsWith('sooner') ? 'is-good' : 'is-bad'}>{delta}</em>}
          </span>
        ) : phase === 'phase2' ? (
          <span className="ahead-goal">Stage 2 · Build wealth</span>
        ) : null}
      </div>

      {/* The next payday, dollar by dollar */}
      <div className="ahead-next">
        <div className="ahead-next-row">
          <div style={{ minWidth: 0 }}>
            <div className="ahead-next-label">Next payday · {inDays(next.days_away)}</div>
            <div className="ahead-next-name">{next.label}{next.bonus && <span className="ahead-tag is-good">Extra pay</span>}</div>
          </div>
          <b className="ahead-next-amt">{m(money0(next.income))}</b>
        </div>
        <div className="ahead-bar" aria-hidden>
          {parts.map((p) => (
            <span key={p.key} className={`ahead-bar-seg is-${p.key}`} style={{ flexGrow: p.amt }} />
          ))}
        </div>
        <div className="ahead-legend">
          {parts.map((p) => (
            <span key={p.key}><i className={`is-${p.key}`} />{p.label} <b>{m(money0(p.amt))}</b></span>
          ))}
        </div>
        {next.shortfall > 0.009 && (
          <div className="ahead-note is-warn"><AlertTriangle size={14} /> Short by {m(money0(next.shortfall))} — the plan asks for more than this pay.</div>
        )}
        {next.wipes.length > 0 && (
          <div className="ahead-note is-good"><PartyPopper size={14} /> Clears {next.wipes.join(' + ')}</div>
        )}
      </div>

      {/* The paydays after it */}
      {later.length > 0 && (
        <div className="ahead-strip">
          {later.map((p) => (
            <div key={`${p.month}-${p.cycle_key}`} className={`ahead-tile${p.tight ? ' is-tight' : ''}${p.bonus ? ' is-bonus' : ''}`}>
              <span className="ahead-tile-date">{shortDateLabel(p.pay_date)}</span>
              <span className="ahead-tile-who">{p.owner === 'Jean' ? 'AJ' : p.owner === 'Henriette' ? 'HF' : p.owner}</span>
              <b className="ahead-tile-amt">{m(money0(p.room))}</b>
              <span className="ahead-tile-to">
                {p.shortfall > 0.009 ? `short ${m(money0(p.shortfall))}` : p.wipes.length ? `clears ${p.wipes[0]}` : p.bonus ? 'extra pay' : p.tight ? 'tight' : `to ${goalWord}`}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Bills about to fall due */}
      {ahead.bills_soon.length > 0 && (
        <div className="ahead-bills">
          <button type="button" className="ahead-bills-toggle" onClick={() => { hapticSelect(); setBillsOpen((v) => !v) }} aria-expanded={billsOpen}>
            <span>
              {ahead.bills_soon.length} bill{ahead.bills_soon.length === 1 ? '' : 's'} due in the next 2 weeks · {m(money0(billsTotal))}
              <em> · all covered</em>
            </span>
            <ChevronDown size={16} style={{ transform: billsOpen ? 'rotate(180deg)' : undefined, transition: 'transform .2s' }} />
          </button>
          {billsOpen && (
            <ul className="ahead-bills-list">
              {ahead.bills_soon.map((b) => (
                <li key={`${b.name}-${b.due_date}`}>
                  <div style={{ minWidth: 0 }}>
                    <div className="ahead-bill-name">{b.name}</div>
                    <div className="ahead-bill-sub">Due {shortDateLabel(b.due_date)}{b.funded_by ? ` · from ${b.funded_by}` : ''}</div>
                  </div>
                  <b>{m(money0(b.amount))}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

export function NextMoves({
  moves,
  busy,
  onAct,
  onDismiss,
}: {
  moves: Move[]
  busy: boolean
  onAct: (m: Move) => void
  onDismiss: (id: string) => void
}) {
  const [more, setMore] = useState(false)
  if (moves.length === 0) return null
  const shown = more ? moves : moves.slice(0, 2)
  return (
    <section className="moves">
      <div className="moves-head"><Sparkles size={14} /> Next moves</div>
      {shown.map((mv) => (
        <div key={mv.id} className={`move is-${mv.tone}`}>
          <span className="move-icon">
            {mv.tone === 'warn' ? <AlertTriangle size={16} /> : mv.tone === 'good' ? <PartyPopper size={16} /> : <Lightbulb size={16} />}
          </span>
          <div className="move-body">
            <div className="move-title">{mv.title}</div>
            {mv.detail && <div className="move-detail">{mv.detail}</div>}
            {mv.cta && mv.action && (
              <button type="button" className="vision-pill move-cta" disabled={busy} onClick={() => { hapticTap(); onAct(mv) }}>{mv.cta}</button>
            )}
          </div>
          <button type="button" className="move-dismiss" aria-label="Dismiss" onClick={() => { hapticSelect(); onDismiss(mv.id) }}><X size={14} /></button>
        </div>
      ))}
      {moves.length > 2 && (
        <button type="button" className="moves-more" onClick={() => { hapticSelect(); setMore((v) => !v) }}>
          {more ? 'Show less' : `${moves.length - 2} more`}
        </button>
      )}
    </section>
  )
}
