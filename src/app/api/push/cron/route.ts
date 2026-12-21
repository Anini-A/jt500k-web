import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { safeEqual } from '@/lib/auth'
import { serverToday } from '@/lib/date'
import { loadUnifiedDebts } from '@/lib/debtMath'
import { getVapidConfig, sendWebPush, type WebPushMessage } from '@/lib/webPush'
import {
  ALLOCATION_START_MONTH,
  addMonthsYM,
  computeMonthProposals,
  generateMonthCycles,
  type AllocationPhase,
  type AllocationPlanItem,
  type AllocationStream,
  type PaydayRunRecord,
} from '@/lib/allocations'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const money = (n: number) =>
  n.toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })
const cleanDebt = (name: string) =>
  name.replace(/^JH Margin - /i, '').replace(/^HF RBC Loan - /i, 'RBC Loan · ')

async function handleCron(req: NextRequest) {
  const cronSecret = (process.env.CRON_SECRET || '').trim()
  const authHeader = req.headers.get('authorization') || ''
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!cronSecret || !bearer || !safeEqual(bearer, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const vapid = getVapidConfig()
  if (!vapid) {
    return NextResponse.json({ ok: false, error: 'VAPID keys not configured' }, { status: 503 })
  }

  const { data: hh } = await supabaseAdmin
    .from('households')
    .select('id, allocation_phase')
    .order('created_at')
    .limit(1)
    .maybeSingle()
  if (!hh) return NextResponse.json({ ok: true, skipped: 'no-household', triggered: [] })

  const { data: subs } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('household_id', hh.id)
  if (!subs || subs.length === 0) {
    return NextResponse.json({ ok: true, skipped: 'no-subscribers', triggered: [] })
  }

  const todayISO = serverToday()
  const curMonth = todayISO.slice(0, 7)
  const startM = curMonth < ALLOCATION_START_MONTH ? ALLOCATION_START_MONTH : curMonth
  const phase: AllocationPhase = hh.allocation_phase === 'phase2' ? 'phase2' : 'phase1'

  const [streamsRes, itemsRes, runsRes, logRes, unifiedDebts] = await Promise.all([
    supabaseAdmin.from('allocation_streams').select('*').eq('household_id', hh.id).eq('active', true).order('sort'),
    supabaseAdmin.from('allocation_plan_items').select('*').eq('household_id', hh.id).eq('active', true).order('sort'),
    supabaseAdmin.from('payday_runs').select('*').eq('household_id', hh.id).in('status', ['draft', 'funded']).gte('month', ALLOCATION_START_MONTH).order('pay_date'),
    supabaseAdmin.from('push_delivery_log').select('delivery_key').eq('household_id', hh.id),
    loadUnifiedDebts().catch(() => []),
  ])

  const streams: AllocationStream[] = (streamsRes.data ?? []).map((s: any) => ({
    id: s.id,
    key: s.key,
    name: s.name,
    owner: s.owner,
    cadence: s.cadence,
    default_amount: Number(s.default_amount) || 0,
    anchor_date: s.anchor_date || null,
    monthly_day: s.monthly_day != null ? Number(s.monthly_day) : null,
    role: s.role,
    sort: Number(s.sort) || 0,
    active: s.active !== false,
  }))

  const planItems: AllocationPlanItem[] = (itemsRes.data ?? []).map((p: any) => ({
    id: p.id,
    phase: p.phase || 'all',
    stream_key: p.stream_key || 'household',
    name: p.name,
    category: p.category,
    bucket: p.bucket,
    monthly_amount: Number(p.monthly_amount) || 0,
    due_day: p.due_day != null ? Number(p.due_day) : null,
    split_rule: p.split_rule || 'auto',
    cycle_1_amount: p.cycle_1_amount != null ? Number(p.cycle_1_amount) : null,
    linked_debt_name: p.linked_debt_name || null,
    linked_fund_id: p.linked_fund_id || null,
    linked_registered: p.linked_registered || null,
    sort: Number(p.sort) || 0,
    active: p.active !== false,
    notes: p.notes || null,
  }))

  const allRuns: PaydayRunRecord[] = (runsRes.data ?? []).map((r: any) => ({
    id: r.id,
    month: r.month,
    cycle_key: r.cycle_key,
    stream_key: r.stream_key,
    pay_date: r.pay_date,
    actual_income: Number(r.actual_income) || 0,
    status: r.status || 'funded',
    transfers: Array.isArray(r.transfers) ? r.transfers : [],
    notes: r.notes || null,
    confirmed_at: r.confirmed_at,
  }))

  const fundedKeys = new Set(allRuns.filter((r) => r.status === 'funded').map((r) => `${r.month}:${r.cycle_key}`))
  const runsByKey = new Map(allRuns.map((r) => [`${r.month}:${r.cycle_key}`, r]))
  const sentKeys = new Set((logRes.data ?? []).map((r: any) => String(r.delivery_key)))
  const activeDebts = unifiedDebts
    .map((d) => ({ name: d.name, remaining: d.remaining }))
    .filter((d) => d.remaining > 0.009)

  const lookMonths = [startM, addMonthsYM(startM, 1)]
  const activeSubs = [...subs]
  const goneIds = new Set<string>()
  const triggered: { key: string; sent: number }[] = []

  const sendToAll = async (msg: WebPushMessage): Promise<number> => {
    let sent = 0
    for (const s of activeSubs) {
      if (goneIds.has(s.id as string)) continue
      try {
        const res = await sendWebPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, msg, vapid)
        if (res.ok) sent += 1
        else if (res.gone) goneIds.add(s.id as string)
      } catch {
        // continue to remaining devices
      }
    }
    return sent
  }

  for (const ym of lookMonths) {
    const mCycs = generateMonthCycles(ym, streams)
    const fundedRunsByCycleKey: Record<string, PaydayRunRecord | null> = {}
    for (const c of mCycs) fundedRunsByCycleKey[c.cycle_key] = runsByKey.get(`${ym}:${c.cycle_key}`) ?? null

    const propMap = computeMonthProposals({
      month: ym,
      cycles: mCycs,
      fundedRunsByCycleKey,
      planItems,
      phase,
      debts: activeDebts,
    })

    for (const c of mCycs) {
      if (fundedKeys.has(`${ym}:${c.cycle_key}`)) continue
      const daysSince = Math.round(
        (Date.parse(todayISO + 'T00:00:00Z') - Date.parse(c.pay_date + 'T00:00:00Z')) / 86400000,
      )

      if (daysSince === 0) {
        const deliveryKey = `payday:${ym}:${c.cycle_key}`
        if (sentKeys.has(deliveryKey)) continue
        const prop = propMap[c.cycle_key]
        const wiped = prop
          ? prop.transfers.filter((t) => t.wipes_out_debt && t.debt_name).map((t) => cleanDebt(t.debt_name!))
          : []
        const topBuckets = prop
          ? prop.buckets.filter((b) => b.amount > 0).slice(0, 3).map((b) => `${b.bucket} ${money(b.amount)}`).join(' · ')
          : ''
        const body = [
          topBuckets || `Tap to allocate ${money(c.default_amount)}.`,
          wiped.length > 0 ? `Wipes out ${wiped.join(' + ')}!` : '',
        ].filter(Boolean).join(' — ')

        const sent = await sendToAll({
          title: `Payday: ${c.short_label} (${money(c.default_amount)})`,
          body,
          url: '/',
          tag: deliveryKey,
        })
        if (sent > 0) {
          await supabaseAdmin.from('push_delivery_log').upsert(
            { household_id: hh.id, delivery_key: deliveryKey, sent_count: sent },
            { onConflict: 'household_id,delivery_key' },
          )
          sentKeys.add(deliveryKey)
        }
        triggered.push({ key: deliveryKey, sent })
      } else if (daysSince === 2) {
        const deliveryKey = `reminder2d:${ym}:${c.cycle_key}`
        if (sentKeys.has(deliveryKey)) continue
        const sent = await sendToAll({
          title: `Reminder: ${c.short_label} still open`,
          body: `Tap to mark your ${c.short_label} transfers allocated.`,
          url: '/',
          tag: deliveryKey,
        })
        if (sent > 0) {
          await supabaseAdmin.from('push_delivery_log').upsert(
            { household_id: hh.id, delivery_key: deliveryKey, sent_count: sent },
            { onConflict: 'household_id,delivery_key' },
          )
          sentKeys.add(deliveryKey)
        }
        triggered.push({ key: deliveryKey, sent })
      }
    }
  }

  if (goneIds.size > 0) {
    await supabaseAdmin.from('push_subscriptions').delete().in('id', [...goneIds])
  }

  return NextResponse.json({ ok: true, today: todayISO, triggered })
}

export const POST = handleCron
export const GET = handleCron
