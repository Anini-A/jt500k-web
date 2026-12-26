'use client'
import { useEffect, useSyncExternalStore } from 'react'
import type { LucideIcon } from 'lucide-react'

/**
 * Context-aware dock: each non-Allocate page registers what the dock should offer
 * (one primary action, up to two secondary icon actions, an optional attention chip).
 * BottomNav renders it. Allocate keeps its own richer store (allocateDock).
 */
export interface DockAction {
  key: string
  label: string
  Icon?: LucideIcon
  onClick: () => void
  disabled?: boolean
  busy?: boolean
  attention?: boolean
}
export interface DockChip {
  label: string
  onClick: () => void
  tone?: 'attention' | 'info'
}
export interface PageDockSpec {
  primary: DockAction
  actions?: DockAction[]
  chip?: DockChip | null
}

export interface PageDockState { owner: string | null; spec: PageDockSpec | null }
const EMPTY: PageDockState = { owner: null, spec: null }
let state: PageDockState = EMPTY
const listeners = new Set<() => void>()
const emit = () => { for (const fn of listeners) fn() }

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

/** Which page registered the dock, and what it offers. Check `owner` against the current page. */
export function usePageDockState(): PageDockState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY)
}

/** Register the dock for a page. Re-publishes every render (cheap); clears on unmount. */
export function usePageDock(page: string, next: PageDockSpec | null) {
  useEffect(() => { state = { owner: page, spec: next }; emit() })
  useEffect(() => () => {
    if (state.owner === page) { state = EMPTY; emit() }
  }, [page])
}
