import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { getVapidConfig, sendWebPush } from '@/lib/webPush'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

async function getHouseholdId(): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('households')
    .select('id')
    .order('created_at')
    .limit(1)
    .maybeSingle()
  return (data?.id as string) ?? null
}

async function countDevices(householdId: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('household_id', householdId)
  return count ?? 0
}

export async function GET() {
  const vapid = getVapidConfig()
  const hh = await getHouseholdId()
  const deviceCount = hh ? await countDevices(hh) : 0
  return NextResponse.json(
    {
      configured: !!vapid,
      publicKey: vapid?.publicKey ?? null,
      deviceCount,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function POST(req: NextRequest) {
  try {
    const hh = await getHouseholdId()
    if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })
    const b = await req.json().catch(() => ({}))
    const action = String(b.action || '')

    if (action === 'subscribe') {
      const endpoint = String(b.endpoint || '').trim()
      const p256dh = String(b.keys?.p256dh || '').trim()
      const auth = String(b.keys?.auth || '').trim()
      const deviceLabel = b.deviceLabel ? String(b.deviceLabel).trim().slice(0, 80) : null

      if (!endpoint.startsWith('https://') || !p256dh || !auth) {
        return NextResponse.json({ error: 'Invalid push subscription payload' }, { status: 400 })
      }

      const { error } = await supabaseAdmin
        .from('push_subscriptions')
        .upsert(
          {
            household_id: hh,
            endpoint,
            p256dh,
            auth,
            device_label: deviceLabel,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'household_id,endpoint' },
        )
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })

      return NextResponse.json({ ok: true, deviceCount: await countDevices(hh) })
    }

    if (action === 'unsubscribe') {
      const endpoint = String(b.endpoint || '').trim()
      if (!endpoint) return NextResponse.json({ error: 'endpoint required' }, { status: 400 })
      const { error } = await supabaseAdmin
        .from('push_subscriptions')
        .delete()
        .eq('household_id', hh)
        .eq('endpoint', endpoint)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })

      return NextResponse.json({ ok: true, deviceCount: await countDevices(hh) })
    }

    if (action === 'test') {
      const vapid = getVapidConfig()
      if (!vapid) {
        return NextResponse.json({ error: 'Push notifications are not configured on the server yet' }, { status: 503 })
      }
      const targetEndpoint = b.endpoint ? String(b.endpoint).trim() : null
      let query = supabaseAdmin
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('household_id', hh)
      if (targetEndpoint) query = query.eq('endpoint', targetEndpoint)

      const { data: subs, error } = await query
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      if (!subs || subs.length === 0) {
        return NextResponse.json({ error: 'No subscribed device found' }, { status: 404 })
      }

      let sent = 0
      let lastStatus = 0
      const goneIds: string[] = []
      for (const s of subs) {
        try {
          const res = await sendWebPush(
            { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth },
            {
              title: 'Journey 500K · Push Active ✓',
              body: 'Payday alerts will buzz at 8:00 AM on payday mornings — tap to open Allocate.',
              url: '/',
              tag: 'jt500k-test',
            },
            vapid,
          )
          lastStatus = res.status
          if (res.ok) sent += 1
          else if (res.gone) goneIds.push(s.id as string)
        } catch {
          // keep trying remaining devices
        }
      }

      if (goneIds.length > 0) {
        await supabaseAdmin.from('push_subscriptions').delete().in('id', goneIds)
      }

      if (sent === 0) {
        return NextResponse.json(
          { error: `Push service did not accept delivery (status ${lastStatus || 'network'})` },
          { status: 502 },
        )
      }
      return NextResponse.json({ ok: true, sent, deviceCount: await countDevices(hh) })
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Push action failed' }, { status: 500 })
  }
}
