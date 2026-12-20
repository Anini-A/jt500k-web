import { NextRequest, NextResponse } from 'next/server'
import { AUTH_COOKIE, safeEqual, sitePassword, tokenFor } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const MAX_ATTEMPTS = 10
const WINDOW_MS = 15 * 60 * 1000
const attempts = new Map<string, { count: number; resetAt: number }>()

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  return req.headers.get('x-real-ip')?.trim() || 'unknown'
}

// POST /api/auth  { password }  → sets the auth cookie if correct.
export async function POST(req: NextRequest) {
  const ip = clientIp(req)
  const now = Date.now()
  const entry = attempts.get(ip)
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000)
    return NextResponse.json(
      { error: 'Too many failed attempts. Try again later.' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    )
  }

  const { password } = await req.json().catch(() => ({ password: '' }))
  const expected = sitePassword()

  if (!expected) {
    // No password configured → gate is effectively disabled.
    return NextResponse.json({ ok: true, disabled: true })
  }
  if (typeof password !== 'string' || !safeEqual(password, expected)) {
    const cur = !entry || entry.resetAt <= now ? { count: 1, resetAt: now + WINDOW_MS } : { count: entry.count + 1, resetAt: entry.resetAt }
    attempts.set(ip, cur)
    return NextResponse.json({ error: 'Incorrect password' }, { status: 401 })
  }

  attempts.delete(ip)
  const token = await tokenFor(expected)
  const res = NextResponse.json({ ok: true })
  res.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365, // 1 year — "remembered on this device"
  })
  return res
}

// DELETE /api/auth  → sign out
export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.set(AUTH_COOKIE, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  })
  return res
}
