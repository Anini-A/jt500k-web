// Shared-password gate helpers. Works in both Node and Edge (middleware)
// runtimes via the Web Crypto API.

const SALT = 'jt500k::v1'

export function sitePassword(): string {
  return process.env.SITE_PASSWORD || ''
}

// Deterministic session token derived from the password, so middleware can
// validate the cookie without a database lookup.
export async function tokenFor(password: string): Promise<string> {
  const data = new TextEncoder().encode(SALT + ':' + password)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// Constant-time string comparison (works in both Node and Edge runtimes).
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  const len = Math.max(ab.length, bb.length)
  let diff = ab.length ^ bb.length
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0)
  }
  return diff === 0
}

export const AUTH_COOKIE = 'jt_auth'
