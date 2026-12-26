'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ChevronLeft, ChevronRight, Lock, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { checkEngine, type EngineCheckResult, type EngineIssue } from '@/lib/engineCheck'
import { getJSON, cachedValue } from '@/lib/fresh'
import { hapticSelect, hapticTap } from '@/lib/haptics'
import { usePrivacy } from '@/lib/privacy'
import { STAGES } from '@/lib/stages'
import {
  ALL_PLAN_BUCKETS,
  computeMonthProposals,
  monthShortLabel,
  round2,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type CycleProposal,
  type DebtBalance,
  type PaydayCycle,
} from '@/lib/allocations'

/* ─────────────────────────────────────────────────────────────────────────────
   The 2027 Plan
   One plan, two stages. Lines are grouped by where the money goes, and each line
   reads as a sentence ("$100 from each AJ Pay"). Automatic lines are shown but
   locked: they're the engine, not something to configure.
   ───────────────────────────────────────────────────────────────────────────── */

export interface PlanData {
  month: string
  phase: AllocationPhase
  streams: AllocationStream[]
  planItems: AllocationPlanItem[]
  funds: { id: string; name: string }[]
  debts: DebtBalance[]
  cycles: { cycle: PaydayCycle; proposal: CycleProposal }[]
  debtFreeMonth?: string | null
}

const money = (n: number) =>
  n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })

const ACCOUNT_NOTES: Record<string, string> = {
  'Bills Hub': 'Housing, utilities, gym and Noah',
  'Food Account': 'Groceries and eating out',
  'Car Account': 'MPI, gas and upkeep',
  'HF Personal': 'Henriette’s money',
  'AJ Personal': 'Jean’s money',
  'Paycheque Hub': 'Stays in the joint landing account',
  HISA: 'Emergency and home reserves',
  'Travel Saving': 'Trips and getaways',
  TFSA: 'Tax-free investing',
}
const ACCOUNT_ORDER = ALL_PLAN_BUCKETS as readonly string[]

// Play the plan forward a year from this month with the real engine.
function runCheck(data: PlanData, planItems: AllocationPlanItem[] = data.planItems): EngineCheckResult {
  return checkEngine({ startMonth: data.month, months: 12, streams: data.streams, planItems, debts: data.debts, phase: data.phase })
}
const issueKey = (i: EngineIssue) => `${i.kind}|${i.line ?? ''}`
// One row per problem, not per month: "Mortgage got $0 of $1,340 · 12 months".
function groupIssues(issues: EngineIssue[]) {
  const map = new Map<string, { first: EngineIssue; months: Set<string>; count: number }>()
  for (const i of issues) {
    const g = map.get(issueKey(i)) ?? { first: i, months: new Set<string>(), count: 0 }
    g.months.add(i.month)
    g.count++
    map.set(issueKey(i), g)
  }
  return [...map.values()].map((g) => {
    const more = g.months.size > 1 ? `${g.months.size} months` : g.count > 1 ? `${g.count} paydays` : ''
    return {
    text: more ? g.first.message.replace(/\.$/, '') : g.first.message,
    more,
    soft: g.first.kind === 'underfunded' || g.first.kind === 'shortfall' || g.first.kind === 'unreachable_due',
    }
  })
}
const monthSpan = (from: string, months: number) => {
  const to = new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + months - 1, 1)
  const toYM = `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}`
  return `${monthShortLabel(from)}–${monthShortLabel(toYM)} ${toYM.slice(0, 4)}`
}

const isAutomatic = (it: AllocationPlanItem) =>
  it.split_rule === 'debt_snowball' || it.split_rule === 'flex_remainder' || it.linked_debt_name === '*snowball*'
const isCcb = (it: AllocationPlanItem) => it.stream_key === 'ccb'

function regularCycles(cycles: PlanData['cycles']) {
  return cycles.map((c) => c.cycle).filter((c) => c.role !== 'ccb' && !c.is_bonus_paycheque)
}

/** One-line, human description of when a line moves money. */
function describe(it: AllocationPlanItem, data: PlanData): { when: string; each?: string } {
  if (isCcb(it)) return { when: 'From the CCB deposit on the 20th' }
  if (it.split_rule === 'debt_snowball' || it.linked_debt_name === '*snowball*') return { when: 'Everything left each payday, smallest debt first' }
  if (it.split_rule === 'flex_remainder') return { when: `Everything left each payday` }
  if (it.due_day) return { when: `Due on the ${ordinal(it.due_day)} · from the payday before` }
  const reg = regularCycles(data.cycles)
  const stream = data.streams.find((s) => s.key === it.stream_key)
  if (stream && (it.split_rule === 'auto' || it.split_rule === '50_50')) {
    const n = reg.filter((c) => c.stream_key === stream.key).length || 2
    return { when: `From each ${stream.name}`, each: `${money(round2(it.monthly_amount / n))} × ${n}` }
  }
  if (it.split_rule === 'cycle_1') return { when: 'First payday of the month' }
  if (it.split_rule === 'cycle_2') return { when: 'Mid-month payday' }
  if (it.split_rule === 'custom_c1') return { when: `First payday ${money(it.cycle_1_amount ?? 0)}, rest split evenly` }
  if (it.linked_debt_name && it.split_rule === 'auto') return { when: 'Whichever payday has the most room' }
  const n = reg.length || 4
  return { when: 'Split across every payday', each: `${money(round2(it.monthly_amount / n))} × ${n}` }
}

function ordinal(d: number) {
  const s = ['th', 'st', 'nd', 'rd'], v = d % 100
  return d + (s[(v - 20) % 10] || s[v] || s[0])
}

/* ─────────────────────────────── Sheet ─────────────────────────────── */

export default function PlanSheet({
  data,
  busy,
  onClose,
  onSave,
  onDelete,
  onSetPhase,
  startDraft,
}: {
  data: PlanData
  busy: boolean
  /** Open straight into a new line, pre-filled (from a suggested move). */
  startDraft?: Partial<AllocationPlanItem> | null
  onClose: () => void
  onSave: (item: Partial<AllocationPlanItem>) => Promise<boolean>
  onDelete: (item: AllocationPlanItem) => void
  onSetPhase: (p: AllocationPhase) => void
}) {
  const { m } = usePrivacy()
  const [editing, setEditing] = useState<AllocationPlanItem | 'new' | null>(startDraft ? 'new' : null)
  const check = useMemo(() => runCheck(data), [data])
  const checkGroups = useMemo(() => groupIssues(check.issues), [check])

  const items = data.planItems.filter((p) => p.active)
  const everyMonth = items.filter((p) => p.phase === 'all' && !isAutomatic(p) && !isCcb(p))
  const stage1 = items.filter((p) => p.phase === 'phase1' && !isAutomatic(p) && !isCcb(p))
  const stage2 = items.filter((p) => p.phase === 'phase2' && !isAutomatic(p) && !isCcb(p))
  const automatic = items.filter(isAutomatic)
  const ccb = items.filter(isCcb)

  // Accounts come from the lines themselves, so nothing can be saved somewhere invisible.
  const accounts = useMemo(() => {
    const map = new Map<string, AllocationPlanItem[]>()
    for (const it of everyMonth) {
      if (!map.has(it.bucket)) map.set(it.bucket, [])
      map.get(it.bucket)!.push(it)
    }
    return [...map.entries()]
      .map(([name, lines]) => ({ name, lines, total: round2(lines.reduce((s, x) => s + Number(x.monthly_amount), 0)) }))
      .sort((a, b) => {
        const ia = ACCOUNT_ORDER.indexOf(a.name), ib = ACCOUNT_ORDER.indexOf(b.name)
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || b.total - a.total
      })
  }, [everyMonth])

  // The month at a glance: what comes in, what the plan commits, what the stage sweeps.
  const income = round2(regularCycles(data.cycles).reduce((s, c) => s + c.default_amount, 0))
  const committed = round2(
    items
      .filter((p) => !isAutomatic(p) && !isCcb(p) && (p.phase === 'all' || p.phase === data.phase))
      .reduce((s, p) => s + Number(p.monthly_amount), 0),
  )
  const leftover = round2(Math.max(0, income - committed))

  const row = (it: AllocationPlanItem, showAccount = false) => {
    const d = describe(it, data)
    return (
      <button key={it.id} type="button" className="plan-line" onClick={() => { hapticTap(); setEditing(it) }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="plan-line-name">{it.name}</div>
          <div className="plan-line-when">{d.when}{showAccount ? ` · ${it.bucket}` : ''}</div>
        </div>
        <div className="plan-line-amt">
          <b>{m(money(it.monthly_amount))}</b>
          <span>{d.each ? m(d.each) : 'a month'}</span>
        </div>
        <ChevronRight size={15} className="plan-line-chev" />
      </button>
    )
  }

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card glass modal-tall plan-sheet" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        {editing ? (
          <PlanLineForm
            key={editing === 'new' ? 'new' : editing.id}
            item={editing === 'new' ? null : editing}
            draft={editing === 'new' ? startDraft ?? null : null}
            data={data}
            busy={busy}
            onBack={() => setEditing(null)}
            onSave={async (it) => { if (await onSave(it)) setEditing(null) }}
            onDelete={editing !== 'new' ? () => { onDelete(editing); } : undefined}
          />
        ) : (
          <>
            <div className="plan-head">
              <h2>2027 Plan</h2>
              <button className="modal-x" onClick={onClose}>Done</button>
            </div>

            <div className="modal-scroll-body"><div className="plan-body">
              {/* Stage track: where the plan is on its journey */}
              <section className="plan-stage">
                {(['phase1', 'phase2'] as AllocationPhase[]).map((p) => {
                  const st = STAGES[p]
                  const on = data.phase === p
                  const done = data.phase === 'phase2' && p === 'phase1'
                  return (
                    <div key={p} className={`plan-stage-step${on ? ' is-on' : ''}${done ? ' is-done' : ''}`}>
                      <span className="plan-stage-dot">{st.n}</span>
                      <div style={{ minWidth: 0 }}>
                        <div className="plan-stage-name">
                          {st.label}
                          {on && <span className="plan-stage-now">Now</span>}
                          {!on && p === 'phase2' && data.debtFreeMonth && (
                            <span className="plan-stage-eta">from {monthShortLabel(data.debtFreeMonth)} {data.debtFreeMonth.slice(0, 4)}</span>
                          )}
                        </div>
                        <div className="plan-stage-promise">{st.promise}</div>
                      </div>
                    </div>
                  )
                })}
                <button
                  type="button"
                  className="vision-pill plan-stage-switch"
                  disabled={busy}
                  onClick={() => onSetPhase(data.phase === 'phase1' ? 'phase2' : 'phase1')}
                >
                  {data.phase === 'phase1' ? 'Move to Stage 2' : 'Back to Stage 1'}
                </button>
              </section>

              {/* The month at a glance */}
              <section className="plan-glance">
                <div><span>Comes in</span><b>{m(money(income))}</b></div>
                <div><span>Planned</span><b>{m(money(committed))}</b></div>
                <div><span>{data.phase === 'phase1' ? 'Left for debt' : 'Left to invest'}</span><b className="is-accent">{m(money(leftover))}</b></div>
              </section>

              {/* The engine, checked: every payday of the next 12 months against every rule */}
              <section className={`plan-check${check.ok ? ' is-ok' : ' is-warn'}`}>
                <span className="plan-check-icon">{check.ok ? <ShieldCheck size={18} /> : <AlertTriangle size={18} />}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="plan-check-title">{check.ok ? 'Plan checked — holds all year' : `${checkGroups.length} thing${checkGroups.length === 1 ? '' : 's'} to look at`}</div>
                  <div className="plan-check-sub">
                    {monthSpan(data.month, check.months)} · {check.paydays} paydays
                    {check.ok ? ' · every bill before its due day, every dollar placed' : ''}
                  </div>
                  {!check.ok && (
                    <ul className="plan-check-list">
                      {checkGroups.slice(0, 4).map((g, idx) => (
                        <li key={idx}>{g.text}{g.more && <span> · {g.more}</span>}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              <button type="button" className="plan-add" onClick={() => { hapticSelect(); setEditing('new') }}>
                <Plus size={16} strokeWidth={2.4} /> Add a line
              </button>

              <PlanGroup title="Every month" note="Runs in both stages">
                {accounts.map((a) => (
                  <div key={a.name} className="plan-account">
                    <div className="plan-account-head">
                      <div style={{ minWidth: 0 }}>
                        <div className="plan-account-name">{a.name}</div>
                        {ACCOUNT_NOTES[a.name] && <div className="plan-account-note">{ACCOUNT_NOTES[a.name]}</div>}
                      </div>
                      <b className="plan-account-total">{m(money(a.total))}<span>/mo</span></b>
                    </div>
                    <div className="plan-account-lines">{a.lines.map((it) => row(it))}</div>
                  </div>
                ))}
              </PlanGroup>

              {stage1.length > 0 && (
                <PlanGroup title="Only in Stage 1" note={data.phase === 'phase1' ? 'Active now' : 'Paused'}>
                  <div className="plan-account"><div className="plan-account-lines">{stage1.map((it) => row(it, true))}</div></div>
                </PlanGroup>
              )}
              {stage2.length > 0 && (
                <PlanGroup title="Only in Stage 2" note={data.phase === 'phase2' ? 'Active now' : 'Starts after debt'}>
                  <div className="plan-account"><div className="plan-account-lines">{stage2.map((it) => row(it, true))}</div></div>
                </PlanGroup>
              )}

              {automatic.length > 0 && (
                <PlanGroup title="Automatic" note="The engine — not edited here">
                  <div className="plan-account">
                    <div className="plan-account-lines">
                      {automatic.map((it) => (
                        <div key={it.id} className="plan-line is-locked">
                          <Lock size={14} className="plan-line-lock" />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="plan-line-name">{it.name}</div>
                            <div className="plan-line-when">
                              {it.phase === 'phase1' ? 'Stage 1' : it.phase === 'phase2' ? 'Stage 2' : 'Always'} · {describe(it, data).when} → {it.bucket}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </PlanGroup>
              )}

              {ccb.length > 0 && (
                <PlanGroup title="Noah’s CCB" note="Separate from paydays">
                  <div className="plan-account"><div className="plan-account-lines">{ccb.map((it) => row(it, true))}</div></div>
                </PlanGroup>
              )}
            </div></div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

function PlanGroup({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="plan-group">
      <div className="plan-group-label"><span>{title}</span>{note && <em>{note}</em>}</div>
      <div className="plan-group-body">{children}</div>
    </section>
  )
}

/* ─────────────────────────────── Line form ─────────────────────────────── */

type Often = 'every' | 'twice' | 'once' | 'room' | 'custom'
type OnceWhen = 'due' | 'first' | 'mid'
type Applies = 'all' | 'phase1' | 'phase2'

function PlanLineForm({
  item,
  data,
  busy,
  onBack,
  onSave,
  onDelete,
  draft,
}: {
  item: AllocationPlanItem | null
  draft?: Partial<AllocationPlanItem> | null
  data: PlanData
  busy: boolean
  onBack: () => void
  onSave: (it: Partial<AllocationPlanItem>) => void
  onDelete?: () => void
}) {
  const { m } = usePrivacy()
  const ccbLine = !!item && isCcb(item)
  const reg = regularCycles(data.cycles)
  const payStreams = data.streams.filter((s) => s.active && s.role !== 'ccb')
  const countFor = (streamKey: string) => reg.filter((c) => c.stream_key === streamKey).length || 2
  const everyN = reg.length || 4

  // Read an existing line back into the questions it answers.
  const initial = useMemo(() => {
    const it = item ?? (draft?.monthly_amount ? (draft as AllocationPlanItem) : null)
    if (!it) return { often: 'twice' as Often, onceWhen: 'due' as OnceWhen, stream: payStreams[0]?.key ?? '', each: '', due: '' }
    const amt = Number(it.monthly_amount) || 0
    if (it.due_day) return { often: 'once' as Often, onceWhen: 'due' as OnceWhen, stream: payStreams[0]?.key ?? '', each: String(amt), due: String(it.due_day) }
    if (it.split_rule === 'cycle_1') return { often: 'once' as Often, onceWhen: 'first' as OnceWhen, stream: payStreams[0]?.key ?? '', each: String(amt), due: '' }
    if (it.split_rule === 'cycle_2') return { often: 'once' as Often, onceWhen: 'mid' as OnceWhen, stream: payStreams[0]?.key ?? '', each: String(amt), due: '' }
    if (it.split_rule === 'custom_c1') return { often: 'custom' as Often, onceWhen: 'due' as OnceWhen, stream: payStreams[0]?.key ?? '', each: String(amt), due: '' }
    const own = payStreams.find((s) => s.key === it.stream_key)
    if (own) return { often: 'twice' as Often, onceWhen: 'due' as OnceWhen, stream: own.key, each: String(round2(amt / countFor(own.key))), due: '' }
    if (it.linked_debt_name && it.split_rule === 'auto') return { often: 'room' as Often, onceWhen: 'due' as OnceWhen, stream: payStreams[0]?.key ?? '', each: String(amt), due: '' }
    return { often: 'every' as Often, onceWhen: 'due' as OnceWhen, stream: payStreams[0]?.key ?? '', each: String(round2(amt / everyN)), due: '' }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [name, setName] = useState(item?.name ?? draft?.name ?? '')
  const [category, setCategory] = useState(item?.category ?? draft?.category ?? '')
  const [often, setOften] = useState<Often>(initial.often)
  const [onceWhen, setOnceWhen] = useState<OnceWhen>(initial.onceWhen)
  const [stream, setStream] = useState(initial.stream)
  const [each, setEach] = useState(initial.each)
  const [due, setDue] = useState(initial.due)
  const [firstAmt, setFirstAmt] = useState(item?.cycle_1_amount != null ? String(item.cycle_1_amount) : '')
  const [bucket, setBucket] = useState(item?.bucket ?? draft?.bucket ?? '')
  const [newBucket, setNewBucket] = useState('')
  const [applies, setApplies] = useState<Applies>(item?.phase ?? 'all')
  const [fundId, setFundId] = useState(item?.linked_fund_id ?? '')
  const [debtName, setDebtName] = useState(item?.linked_debt_name && item.linked_debt_name !== '*snowball*' ? item.linked_debt_name : '')
  const [advanced, setAdvanced] = useState(!!(item?.linked_fund_id || (item?.linked_debt_name && item.linked_debt_name !== '*snowball*')))
  const [cats, setCats] = useState<string[]>(() => (cachedValue<{ name: string }[]>('/api/categories') ?? []).map((c) => c.name))

  useEffect(() => {
    getJSON('/api/categories').then((d) => Array.isArray(d) && d.length && setCats(d.map((c: any) => c.name))).catch(() => {})
  }, [])

  const eachNum = Math.max(0, parseFloat(each) || 0)
  const times = often === 'every' ? everyN : often === 'twice' ? countFor(stream) : 1
  const monthly = ccbLine ? eachNum : round2(eachNum * times)
  const finalBucket = bucket === '__new__' ? newBucket.trim() : bucket

  const accountOptions = useMemo(() => {
    const set = new Set<string>(ACCOUNT_ORDER.filter((b) => b !== 'Noah RESP' && b !== 'JH Margin'))
    for (const it of data.planItems) if (!isCcb(it) && !isAutomatic(it)) set.add(it.bucket)
    if (item?.bucket) set.add(item.bucket)
    return [...set]
  }, [data.planItems, item])

  const build = (): Partial<AllocationPlanItem> => {
    if (ccbLine && item) return { ...item, name: name.trim(), monthly_amount: monthly }
    const linkDebt = debtName || null
    const base: Partial<AllocationPlanItem> = {
      id: item?.id,
      name: name.trim(),
      category: category || item?.category || 'Misc',
      bucket: finalBucket,
      phase: applies,
      linked_fund_id: fundId || null,
      linked_debt_name: linkDebt,
      linked_registered: item?.linked_registered ?? null,
      sort: item?.sort ?? 85,
      active: true,
      monthly_amount: monthly,
      cycle_1_amount: null,
      due_day: null,
      stream_key: 'household',
      // With a debt link, 'auto' means "wherever there's room"; '50_50' keeps an even split.
      split_rule: linkDebt ? '50_50' : 'auto',
    }
    if (often === 'twice') return { ...base, stream_key: stream }
    if (often === 'once') {
      if (onceWhen === 'due') return { ...base, due_day: Math.min(31, Math.max(1, Number(due) || 1)), split_rule: 'auto' }
      return { ...base, split_rule: onceWhen === 'first' ? 'cycle_1' : 'cycle_2' }
    }
    if (often === 'room') return { ...base, split_rule: 'auto' }
    if (often === 'custom') return { ...base, split_rule: 'custom_c1', cycle_1_amount: Math.max(0, parseFloat(firstAmt) || 0) }
    return base
  }

  // Live preview: run the real engine with this line in place.
  const preview = useMemo(() => {
    if (!finalBucket || monthly <= 0) return null
    const draft = { ...(item ?? {}), ...build(), id: item?.id ?? '__draft__' } as AllocationPlanItem
    if (draft.phase !== 'all' && draft.phase !== data.phase) return { note: `Starts in ${STAGES[draft.phase as AllocationPhase].label.split(' · ')[0]} — nothing moves this month.`, rows: [] as { label: string; amt: number }[] }
    const others = data.planItems.filter((p) => p.id !== draft.id)
    const cycles = data.cycles.map((c) => c.cycle)
    const map = computeMonthProposals({ month: data.month, cycles, planItems: [...others, draft], phase: data.phase, debts: data.debts })
    const rows = cycles
      .map((c) => ({ label: c.short_label, amt: round2((map[c.cycle_key]?.transfers ?? []).filter((t) => t.item_id === draft.id).reduce((s, t) => s + t.amount, 0)) }))
      .filter((r) => r.amt > 0)
    return { note: null as string | null, rows }
  }, [name, category, often, onceWhen, stream, each, due, firstAmt, bucket, newBucket, applies, fundId, debtName]) // eslint-disable-line react-hooks/exhaustive-deps

  // Look ahead: what this line would change across the next 12 months, versus the plan as it is.
  const baseCheck = useMemo(() => runCheck(data), [data])
  const ahead = useMemo(() => {
    if (!finalBucket || monthly <= 0) return null
    const draft = { ...(item ?? {}), ...build(), id: item?.id ?? '__draft__', active: true, sort: item?.sort ?? 999 } as AllocationPlanItem
    const res = runCheck(data, [...data.planItems.filter((p) => p.id !== draft.id), draft])
    const before = new Set(baseCheck.issues.map(issueKey))
    const fresh = res.issues.filter((i) => !before.has(issueKey(i)))
    return { res, groups: groupIssues(fresh) }
  }, [baseCheck, name, category, often, onceWhen, stream, each, due, firstAmt, bucket, newBucket, applies, fundId, debtName]) // eslint-disable-line react-hooks/exhaustive-deps

  const valid = !!name.trim() && !!finalBucket && monthly > 0 && (often !== 'once' || onceWhen !== 'due' || !!due) && (often !== 'room' || !!debtName)

  const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" className={`vision-pill plan-chip${on ? ' active' : ''}`} onClick={() => { hapticSelect(); onClick() }}>{children}</button>
  )

  return (
    <>
      <div className="plan-head">
        <button type="button" className="plan-back" onClick={onBack}><ChevronLeft size={18} /> Plan</button>
        <h2 className="plan-head-title">{item ? 'Edit line' : 'New line'}</h2>
        <span style={{ width: 64 }} />
      </div>

      <div className="modal-scroll-body"><div className="plan-body plan-form">
        <label className="plan-q">
          <span className="plan-q-label">What is it?</span>
          <input className="vision-input plan-input" placeholder="e.g. Girl’s trip" value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        {!ccbLine && (
          <label className="plan-q">
            <span className="plan-q-label">Category</span>
            <select className="vision-input plan-input" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="" disabled>Choose a category</option>
              {[...new Set([...(category ? [category] : []), ...cats])].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}

        {!ccbLine && (
          <div className="plan-q">
            <span className="plan-q-label">How often?</span>
            <div className="plan-chips">
              <Chip on={often === 'every'} onClick={() => setOften('every')}>Every payday</Chip>
              <Chip on={often === 'twice'} onClick={() => setOften('twice')}>Twice a month</Chip>
              <Chip on={often === 'once'} onClick={() => setOften('once')}>Once a month</Chip>
              {(often === 'room' || debtName) && <Chip on={often === 'room'} onClick={() => setOften('room')}>When there’s room</Chip>}
              {often === 'custom' && <Chip on onClick={() => {}}>Custom split</Chip>}
            </div>

            {often === 'twice' && (
              <div className="plan-sub">
                <span className="plan-sub-label">From whose pay?</span>
                <div className="plan-chips">
                  {payStreams.map((s) => (
                    <Chip key={s.key} on={stream === s.key} onClick={() => setStream(s.key)}>{s.name}</Chip>
                  ))}
                </div>
              </div>
            )}
            {often === 'once' && (
              <div className="plan-sub">
                <span className="plan-sub-label">When?</span>
                <div className="plan-chips">
                  <Chip on={onceWhen === 'due'} onClick={() => setOnceWhen('due')}>By a due day</Chip>
                  <Chip on={onceWhen === 'first'} onClick={() => setOnceWhen('first')}>First payday</Chip>
                  <Chip on={onceWhen === 'mid'} onClick={() => setOnceWhen('mid')}>Mid-month</Chip>
                </div>
                {onceWhen === 'due' && (
                  <input className="vision-input plan-input" type="number" inputMode="numeric" min={1} max={31} placeholder="Day of month (1–31)" value={due} onChange={(e) => setDue(e.target.value)} />
                )}
              </div>
            )}
            {often === 'room' && <p className="plan-hint">Goes out on whichever payday has the most cash left after bills.</p>}
          </div>
        )}

        <label className="plan-q">
          <span className="plan-q-label">{ccbLine || often === 'once' || often === 'room' || often === 'custom' ? 'How much a month?' : 'How much each time?'}</span>
          <div className="plan-amount">
            <span>$</span>
            <input className="vision-input plan-input" type="text" inputMode="decimal" placeholder="0.00" value={each} onChange={(e) => setEach(e.target.value.replace(/[^\d.]/g, ''))} />
          </div>
          {!ccbLine && times > 1 && eachNum > 0 && (
            <span className="plan-hint">{m(money(eachNum))} × {times} = <b>{m(money(monthly))} a month</b></span>
          )}
          {often === 'custom' && (
            <div className="plan-sub">
              <span className="plan-sub-label">First payday gets</span>
              <div className="plan-amount"><span>$</span><input className="vision-input plan-input" type="text" inputMode="decimal" value={firstAmt} onChange={(e) => setFirstAmt(e.target.value.replace(/[^\d.]/g, ''))} /></div>
              <span className="plan-hint">The rest is split evenly across the other paydays.</span>
            </div>
          )}
        </label>

        {!ccbLine && (
          <label className="plan-q">
            <span className="plan-q-label">Goes to</span>
            <select className="vision-input plan-input" value={bucket} onChange={(e) => setBucket(e.target.value)}>
              <option value="" disabled>Choose an account</option>
              {accountOptions.map((b) => <option key={b} value={b}>{b}</option>)}
              <option value="__new__">New account…</option>
            </select>
            {bucket === '__new__' && (
              <input className="vision-input plan-input" placeholder="Account name" value={newBucket} onChange={(e) => setNewBucket(e.target.value)} />
            )}
          </label>
        )}

        {!ccbLine && (
          <div className="plan-q">
            <span className="plan-q-label">Applies</span>
            <div className="plan-chips">
              <Chip on={applies === 'all'} onClick={() => setApplies('all')}>Always</Chip>
              <Chip on={applies === 'phase1'} onClick={() => setApplies('phase1')}>Stage 1 only</Chip>
              <Chip on={applies === 'phase2'} onClick={() => setApplies('phase2')}>Stage 2 only</Chip>
            </div>
          </div>
        )}

        {!ccbLine && (
          <div className="plan-q">
            <button type="button" className="plan-advanced-toggle" onClick={() => setAdvanced((v) => !v)}>
              <ChevronRight size={14} style={{ transform: advanced ? 'rotate(90deg)' : 'none', transition: 'transform .2s' }} />
              Advanced · link to a reserve or a debt
            </button>
            {advanced && (
              <div className="plan-sub">
                <span className="plan-sub-label">Counts toward reserve</span>
                <select className="vision-input plan-input" value={fundId} onChange={(e) => setFundId(e.target.value)}>
                  <option value="">None</option>
                  {data.funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <span className="plan-sub-label">Pays down debt</span>
                <select className="vision-input plan-input" value={debtName} onChange={(e) => { setDebtName(e.target.value); if (!e.target.value && often === 'room') setOften('every') }}>
                  <option value="">None</option>
                  {data.debts.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
                </select>
              </div>
            )}
          </div>
        )}

        {preview && (
          <section className="plan-preview">
            <div className="plan-preview-head">Preview · {monthShortLabel(data.month)} {data.month.slice(0, 4)}</div>
            {preview.note ? (
              <div className="plan-hint">{preview.note}</div>
            ) : preview.rows.length ? (
              <>
                {preview.rows.map((r) => (
                  <div key={r.label} className="plan-preview-row"><span>{r.label}</span><b>{m(money(r.amt))}</b></div>
                ))}
                <div className="plan-preview-row is-total"><span>This month</span><b>{m(money(round2(preview.rows.reduce((s, r) => s + r.amt, 0))))}</b></div>
              </>
            ) : (
              <div className="plan-hint">Nothing is scheduled this month.</div>
            )}
          </section>
        )}

        {ahead && (
          <section className={`plan-check is-compact${ahead.groups.length ? ' is-warn' : ' is-ok'}`}>
            <span className="plan-check-icon">{ahead.groups.length ? <AlertTriangle size={16} /> : <ShieldCheck size={16} />}</span>
            <div style={{ minWidth: 0 }}>
              <div className="plan-check-title">
                {ahead.groups.length ? 'This line would cause trouble' : `Fits every payday through ${monthSpan(data.month, ahead.res.months).split('–')[1]}`}
              </div>
              {ahead.groups.length > 0 ? (
                <ul className="plan-check-list">
                  {ahead.groups.slice(0, 3).map((g, idx) => <li key={idx}>{g.text}{g.more && <span> · {g.more}</span>}</li>)}
                </ul>
              ) : (
                <div className="plan-check-sub">
                  {ahead.res.debt_free_month && data.phase === 'phase1'
                    ? `Debt-free ${monthShortLabel(ahead.res.debt_free_month)} ${ahead.res.debt_free_month.slice(0, 4)}${baseCheck.debt_free_month && baseCheck.debt_free_month !== ahead.res.debt_free_month ? ` (was ${monthShortLabel(baseCheck.debt_free_month)})` : ''}`
                    : 'Every bill on time, every dollar placed.'}
                </div>
              )}
            </div>
          </section>
        )}

        <div className="plan-actions">
          <button type="button" className="vision-cta plan-save" disabled={busy || !valid} onClick={() => onSave(build())}>
            {busy ? 'Saving…' : item ? 'Save changes' : 'Add to plan'}
          </button>
          {onDelete && (
            <button type="button" className="plan-delete" disabled={busy} onClick={onDelete}>
              <Trash2 size={14} /> Remove line
            </button>
          )}
        </div>
      </div></div>
    </>
  )
}
