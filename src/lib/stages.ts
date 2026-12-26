import type { AllocationPhase } from './allocations'

/**
 * The plan's two stages, named once. Every screen, toast and notification reads
 * from here so the same idea never appears under different names.
 * (Internally they're still `phase1` / `phase2` in the database.)
 */
export const STAGES: Record<AllocationPhase, { n: 1 | 2; name: string; label: string; promise: string }> = {
  phase1: {
    n: 1,
    name: 'Pay off debt',
    label: 'Stage 1 · Pay off debt',
    promise: 'Whatever is left each payday clears debt, smallest balance first.',
  },
  phase2: {
    n: 2,
    name: 'Build wealth',
    label: 'Stage 2 · Build wealth',
    promise: 'Whatever is left each payday grows TFSAs, travel and the HISA.',
  },
}

export const stageLabel = (p: AllocationPhase) => STAGES[p].label
