'use client'

import { useState } from 'react'
import { hapticSelect } from '@/lib/haptics'
import { usePrivacy } from '@/lib/privacy'
import { monthLongLabel, type AllocationPhase } from '@/lib/allocations'
import type { PlanVsActual, PvaRow } from '@/lib/foresight'

/* ─────────────────────────────────────────────────────────────────────────────
   This month vs plan — what History shows was spent, against what the plan set
   aside, category by category. Everyday spending is projected at its pace; bills
   count at face value. Spending with no line is called out: it comes out of
   what's left for debt (or investing).
   ───────────────────────────────────────────────────────────────────────────── */

const money0 = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`
const PREVIEW = 5

function chip(r: PvaRow, m: (s: string) => string) {
  switch (r.status) {
    case 'over': return { cls: 'is-over', text: `Over ${m(money0(r.diff))}` }
    case 'watch': return { cls: 'is-watch', text: `On pace for ${m(money0(r.projected))}` }
    case 'unplanned': return { cls: 'is-unplanned', text: 'No line' }
    case 'under': return { cls: 'is-under', text: `${m(money0(r.diff))} left` }
    default: return null
  }
}

export default function PlanVsActualCard({ pva, phase }: { pva: PlanVsActual; phase: AllocationPhase }) {
  const { m } = usePrivacy()
  const [all, setAll] = useState(false)
  // Lines get a bar against their plan; spending with no line is named in one callout.
  const planned = pva.rows.filter((r) => r.planned > 0)
  const noLine = pva.rows.filter((r) => r.status === 'unplanned' && r.actual >= 1).sort((a, b) => b.actual - a.actual)
  const rows = all ? planned : planned.slice(0, PREVIEW)
  const named = noLine.slice(0, 3).map((r) => `${r.category} ${m(money0(r.actual))}`)
  const name = monthLongLabel(pva.month).split(' ')[0]

  return (
    <section className="pva-card">
      <div className="pva-head">
        <div style={{ minWidth: 0 }}>
          <div className="pva-title">{name} vs plan</div>
          <div className="pva-sub">
            {pva.day === 0 ? `Starts ${name} 1` : pva.day >= pva.days ? 'Month closed' : `Day ${pva.day} of ${pva.days}`}
          </div>
        </div>
        {pva.has_data && (
          <div className="pva-total">
            <b>{m(money0(pva.actual))}</b>
            <span>of {m(money0(pva.planned))} spent</span>
          </div>
        )}
      </div>

      {!pva.has_data ? (
        <p className="pva-empty">
          Spending you log or import lands here against the plan, category by category — so you see a line running hot while there’s still time to adjust.
        </p>
      ) : (
        <>
          {noLine.length > 0 && (
            <div className="pva-callout">
              <b>{m(money0(pva.unplanned))} spent with no line</b> — {named.join(', ')}{noLine.length > 3 ? ` and ${noLine.length - 3} more` : ''}. It comes out of what’s left {phase === 'phase1' ? 'for debt' : 'to invest'}.
            </div>
          )}
          <ul className="pva-rows">
            {rows.map((r) => {
              const c = chip(r, m)
              const scale = Math.max(r.planned, r.actual, r.projected, 1)
              return (
                <li key={r.category} className={`pva-row is-${r.status}`}>
                  <div className="pva-row-top">
                    <span className="pva-cat">{r.category}</span>
                    <span className="pva-amt">{m(money0(r.actual))}<em> / {r.planned > 0 ? m(money0(r.planned)) : '—'}</em></span>
                  </div>
                  <div className="pva-bar">
                    <span className="pva-bar-fill" style={{ width: `${Math.min(100, (r.actual / scale) * 100)}%` }} />
                    {r.planned > 0 && <span className="pva-bar-plan" style={{ left: `${(r.planned / scale) * 100}%` }} />}
                    {r.status === 'watch' && <span className="pva-bar-proj" style={{ left: `${Math.min(100, (r.projected / scale) * 100)}%` }} />}
                  </div>
                  {c && <span className={`pva-chip ${c.cls}`}>{c.text}</span>}
                </li>
              )
            })}
          </ul>
          {planned.length > PREVIEW && (
            <button type="button" className="pva-more" onClick={() => { hapticSelect(); setAll((v) => !v) }}>
              {all ? 'Show less' : `Show all ${planned.length}`}
            </button>
          )}
        </>
      )}
    </section>
  )
}
