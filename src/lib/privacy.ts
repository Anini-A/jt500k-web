'use client'

import { useEffect, useState } from 'react'

const STORAGE_KEY = 'jt-hide-balances'
const EVENT_NAME = 'jt-privacy-changed'

export function readHidden(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeHidden(next: boolean): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
  } catch { /* ignore storage errors */ }
  document.documentElement.dataset.hideBalances = next ? '1' : '0'
  window.dispatchEvent(new CustomEvent(EVENT_NAME))
}

export function usePrivacy() {
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    const sync = () => {
      const val = readHidden()
      setHidden(val)
      document.documentElement.dataset.hideBalances = val ? '1' : '0'
    }
    sync()
    window.addEventListener(EVENT_NAME, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT_NAME, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  return {
    hidden,
    setHidden: writeHidden,
    toggle: () => writeHidden(!readHidden()),
    m: (formatted: string) => (hidden ? '•••••' : formatted),
  }
}
