import { useSyncExternalStore } from 'react'

export interface AllocateDockSnapshot {
  ready: boolean
  busy: boolean
  isFundedLocked: boolean
  editingFunded: boolean
  checkedCount: number
  totalCount: number
  allChecked: boolean
  onAllocate: (() => void) | null
  onCancelEdit: (() => void) | null
}

const EMPTY: AllocateDockSnapshot = {
  ready: false,
  busy: false,
  isFundedLocked: false,
  editingFunded: false,
  checkedCount: 0,
  totalCount: 0,
  allChecked: false,
  onAllocate: null,
  onCancelEdit: null,
}

let state: AllocateDockSnapshot = EMPTY
const listeners = new Set<() => void>()

export function setAllocateDockState(next: AllocateDockSnapshot) {
  state = next
  for (const fn of listeners) fn()
}

export function resetAllocateDockState() {
  state = EMPTY
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useAllocateDock(): AllocateDockSnapshot {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY)
}
