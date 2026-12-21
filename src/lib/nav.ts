export const nav = { dir: 0 }

export type PageKey = 'allocate' | 'balances' | 'history'

// Three calm destinations matching Option B visionOS Spatial Dock
export const PAGES: { key: PageKey; label: string; mobileLabel: string; href: string }[] = [
  { key: 'allocate', label: 'Allocate', mobileLabel: 'Allocate', href: '/' },
  { key: 'balances', label: 'Balances', mobileLabel: 'Balances', href: '/balances' },
  { key: 'history', label: 'History', mobileLabel: 'History', href: '/history' },
]
