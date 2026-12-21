import { NextRequest, NextResponse } from 'next/server'
import { AUTH_COOKIE, safeEqual, sitePassword, tokenFor } from '@/lib/auth'

// Protect the whole site behind a single shared password.
// In production, fail closed if SITE_PASSWORD is not configured.
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const pw = sitePassword()
  if (!pw) {
    if (process.env.NODE_ENV === 'production') {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Site password not configured' }, { status: 503 })
      }
      return new NextResponse('Site password not configured', { status: 503 })
    }
    return NextResponse.next() // gate disabled in non-production
  }

  // Always allow the login page, the auth endpoint, cron/export endpoints (self-authenticated via Bearer secret), and PWA assets.
  if (
    pathname === '/login' || pathname === '/api/auth' || pathname === '/api/export' ||
    pathname === '/api/push/cron' || pathname === '/sw.js' ||
    pathname === '/manifest.webmanifest' || pathname === '/apple-icon' || pathname === '/icon.svg'
  ) {
    return NextResponse.next()
  }

  const cookie = req.cookies.get(AUTH_COOKIE)?.value
  const expected = await tokenFor(pw)
  if (cookie && safeEqual(cookie, expected)) return NextResponse.next()

  // API calls get a 401; page requests get redirected to /login.
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const url = req.nextUrl.clone()
  url.pathname = '/login'
  return NextResponse.redirect(url)
}

export const config = {
  // Run on everything except Next internals and static asset files.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)'],
}
