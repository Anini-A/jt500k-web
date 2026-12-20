// Cache-buster: append a unique timestamp so the browser/CDN can never serve a
// stale cached copy of a data response. Use together with { cache: 'no-store' }.
export const fresh = (url: string) =>
  `${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`

// Local stale-while-revalidate cache: the last good response for a URL is kept in
// localStorage so the app can paint instantly on a cold/offline open, then refresh.
// Preserves canonical sorted query params (excluding the `_` cache-buster).
const cacheKey = (url: string) => {
  try {
    const u = new URL(url, 'http://local')
    u.searchParams.delete('_')
    u.searchParams.sort()
    const qs = u.searchParams.toString()
    return 'jtcache:' + u.pathname + (qs ? '?' + qs : '')
  } catch {
    return 'jtcache:' + url.split('?')[0]
  }
}

// Synchronously read the last cached value for a URL (for useState initializers).
// Returns null on miss, on the server, or if storage is unavailable.
export function cachedValue<T = any>(url: string): T | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(cacheKey(url))
    return raw ? (JSON.parse(raw) as T) : null
  } catch { return null }
}

// Fetch fresh JSON and cache any successful (2xx, non-error) response.
export const getJSON = async (url: string) => {
  const r = await fetch(fresh(url), { cache: 'no-store' })
  let d: any = null
  try { d = await r.json() } catch { /* non-JSON error body */ }
  if (!r.ok) {
    return d && typeof d === 'object' ? (d.error ? d : { ...d, error: `HTTP ${r.status}` }) : { error: `HTTP ${r.status}` }
  }
  if (d && !d.error && typeof window !== 'undefined') {
    try { localStorage.setItem(cacheKey(url), JSON.stringify(d)) } catch { /* quota/full — ignore */ }
  }
  return d
}

// Clear cached API responses and saved chat history from localStorage (used on sign-out).
export function clearClientCaches() {
  if (typeof window === 'undefined') return
  try {
    const toRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && (k.startsWith('jtcache:') || k === 'jt-chats' || k === 'jt-chat')) toRemove.push(k)
    }
    for (const k of toRemove) localStorage.removeItem(k)
  } catch { /* ignore */ }
}
