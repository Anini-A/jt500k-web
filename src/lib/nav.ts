// Shared nav direction so the page transition knows which way to slide.
// +1 = moving right, -1 = moving left.
export const nav = { dir: 0 }

export type PageKey = 'home' | 'payday' | 'wealth' | 'history'

// Left → right order — shared by top PagePill, mobile BottomNav, and swipe navigation.
export const PAGES: { key: PageKey; label: string; mobileLabel: string; href: string }[] = [
  { key: 'home', label: 'Home', mobileLabel: 'Home', href: '/' },
  { key: 'payday', label: 'Payday & Plan', mobileLabel: 'Payday', href: '/payday' },
  { key: 'wealth', label: 'Wealth & Debt', mobileLabel: 'Wealth', href: '/wealth' },
  { key: 'history', label: 'History & AI', mobileLabel: 'History', href: '/history' },
]
