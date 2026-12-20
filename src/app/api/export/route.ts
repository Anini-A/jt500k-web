import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/fetchAll'
import { AUTH_COOKIE, safeEqual, sitePassword, tokenFor } from '@/lib/auth'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const TABLES: { name: string; orderBy: string | string[] }[] = [
  { name: 'households', orderBy: 'id' },
  { name: 'users', orderBy: 'id' },
  { name: 'categories', orderBy: 'id' },
  { name: 'transactions', orderBy: 'id' },
  { name: 'budgets', orderBy: 'id' },
  { name: 'category_budgets', orderBy: 'id' },
  { name: 'debts', orderBy: 'id' },
  { name: 'holdings', orderBy: 'id' },
  { name: 'manual_assets', orderBy: 'id' },
  { name: 'net_worth_snapshots', orderBy: 'id' },
  { name: 'recurring', orderBy: 'id' },
  { name: 'household_profile', orderBy: 'id' },
  { name: 'bills', orderBy: 'id' },
  { name: 'bill_settings', orderBy: 'household_id' },
  { name: 'bill_accounts', orderBy: 'id' },
  { name: 'cards', orderBy: 'id' },
  { name: 'import_drafts', orderBy: 'id' },
  { name: 'dismissed_notifs', orderBy: ['household_id', 'notif_id'] },
  { name: 'sinking_funds', orderBy: 'id' },
  { name: 'registered_room', orderBy: 'id' },
  { name: 'allocation_streams', orderBy: 'id' },
  { name: 'allocation_plan_items', orderBy: 'id' },
  { name: 'payday_runs', orderBy: 'id' },
  { name: 'reserve_entries', orderBy: 'id' },
]

// GET /api/export — complete snapshot of every table (backup/restore).
// Allowed if the caller is logged in (cookie) or passes Authorization: Bearer BACKUP_TOKEN.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null

  const pw = sitePassword()
  const cookie = req.cookies.get(AUTH_COOKIE)?.value
  const authed = pw
    ? (cookie ? safeEqual(cookie, await tokenFor(pw)) : false)
    : process.env.NODE_ENV !== 'production'
  const backupToken = process.env.BACKUP_TOKEN
  const tokenOk = !!backupToken && !!bearer && safeEqual(bearer, backupToken)
  if (!authed && !tokenOk) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const out: Record<string, any> = { app: 'jt500k', version: 3, exportedAt: new Date().toISOString() }
  const counts: Record<string, number> = {}
  for (const { name, orderBy } of TABLES) {
    try {
      const data = await fetchAllRows(name, '*', undefined, orderBy)
      out[name] = data
      counts[name] = data.length
    } catch (e: any) {
      return NextResponse.json({ error: `${name}: ${e.message}` }, { status: 500 })
    }
  }
  out.counts = counts
  return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } })
}
