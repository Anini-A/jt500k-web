import type { PaydayCycle, TransferLine } from './allocations'

export interface MomentPayload {
  kind: 'encourage' | 'celebrate'
  title: string
  body: string
  suggestion?: string
  durationMs?: number
}

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })

const CELEBRATION_IDEAS = [
  'Small way to celebrate: grab your favourite coffee or warm pastry together this weekend.',
  'Small way to celebrate: cook a favourite dinner at home tonight and toast crossing this one off for good.',
  'Small way to celebrate: take an unhurried evening walk together — one less balance on your shoulders.',
  'Small way to celebrate: do a cosy movie or dessert night at home this week to mark the win.',
]

export function emitMoment(payload: MomentPayload) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<MomentPayload>('vision-moment', { detail: payload }))
}

export function cleanDebtLabel(name: string): string {
  return name.replace(/^JH Margin - /i, '').trim()
}

export function pickCelebrationIdea(debtName: string, allDebtFree: boolean): string {
  if (allDebtFree) {
    return 'Plan a proper family celebration outing with Henriette & Noah — every non-mortgage debt is behind you, and next payday goes straight to wealth.'
  }
  let hash = 0
  for (let i = 0; i < debtName.length; i++) {
    hash = (hash * 31 + debtName.charCodeAt(i)) >>> 0
  }
  return CELEBRATION_IDEAS[hash % CELEBRATION_IDEAS.length]
}

export function buildAllocationMoment({
  cycle,
  transfers,
  phase2Ready,
}: {
  cycle: PaydayCycle
  transfers: TransferLine[]
  phase2Ready: boolean
}): MomentPayload {
  const wiped = transfers.filter((t) => t.wipes_out_debt && t.debt_name)

  // Case A: All non-mortgage debt wiped out
  if (phase2Ready && wiped.length > 0) {
    return {
      kind: 'celebrate',
      title: 'Debt-free milestone!',
      body: 'Every non-mortgage debt is officially $0.',
      suggestion: pickCelebrationIdea(wiped[0].debt_name!, true),
    }
  }

  // Case B: One or more specific debts wiped out
  if (wiped.length > 0) {
    const cleanName = cleanDebtLabel(wiped[0].debt_name!)
    return {
      kind: 'celebrate',
      title: wiped.length === 1 ? `${cleanName} is paid off!` : `${wiped.length} debts paid off!`,
      body: 'Crossed off the snowball list for good — momentum rolls forward automatically.',
      suggestion: pickCelebrationIdea(wiped[0].debt_name!, false),
    }
  }

  const total = transfers.reduce((s, t) => s + t.amount, 0)
  const debtPaid = transfers.filter((t) => !!t.debt_name).reduce((s, t) => s + t.amount, 0)

  // Case C: Partial debt payment — quiet encouragement only
  if (debtPaid > 0) {
    return {
      kind: 'encourage',
      title: 'Steady momentum',
      body: `${money(debtPaid)} knocked off debt — quiet consistency is what gets you to May 2027 and $500K.`,
    }
  }

  // Case D: CCB (Noah RESP)
  if (cycle.stream_key === 'ccb') {
    return {
      kind: 'encourage',
      title: 'Invested for Noah',
      body: `${money(total)} moved to Noah’s RESP — compounding quietly in the background.`,
    }
  }

  // Case E: Phase 2 wealth or AJ Pay living & bills
  if (cycle.role === 'goals') {
    return {
      kind: 'encourage',
      title: 'Wealth bricks laid',
      body: `${money(total)} allocated across TFSAs and reserves — closer to $500K.`,
    }
  }

  return {
    kind: 'encourage',
    title: 'Cycle set',
    body: 'Bills and living buckets are funded for the next two weeks — nothing left to chase.',
  }
}
