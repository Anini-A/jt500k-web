import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { indexMonthlyReturns, reconstructHistory, type MonthlyFlow } from '@/lib/backfill'
import { serverMonth } from '@/lib/date'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const revalidate = 0

const norm = (s: string | null) => (s || '').trim().toLowerCase()
const isOptionsAsset = (a: { name?: string | null; kind?: string | null }) =>
  /option|equity/i.test(String(a.kind || '')) || /option|equity/i.test(String(a.name || ''))

function parseFirstDollar(text: string | undefined | null): number | null {
  if (!text) return null
  const m = String(text).match(/\$\s?([\d,]+(?:\.\d+)?)\s?([KM])?/i)
  if (!m) return null
  let n = parseFloat(m[1].replace(/,/g, ''))
  if (isNaN(n)) return null
  const u = (m[2] || '').toUpperCase()
  if (u === 'K') n *= 1e3
  if (u === 'M') n *= 1e6
  return Math.round(n * 100) / 100
}

function extractHomeEquity(profileData: any): { homeValue: number | null; mortgageBalance: number | null; homeEquity: number | null } {
  const sections: any[] = profileData?.sections || []
  const home = sections.find((s) => s.id === 'home')
  const items: any[] = home?.items || []
  let homeValue: number | null = null
  let purchasedValue: number | null = null
  let mortgageBalance: number | null = null
  for (const it of items) {
    const label = String(it.label || '')
    const val = parseFirstDollar(it.value)
    if (val == null) continue
    if (/valuation|city value|apprais/i.test(label)) homeValue = val
    else if (/purchased/i.test(label)) purchasedValue = val
    else if (/mortgage balance/i.test(label)) mortgageBalance = val
  }
  const effectiveValue = homeValue ?? purchasedValue
  const homeEquity = effectiveValue != null && mortgageBalance != null
    ? Math.round((effectiveValue - mortgageBalance) * 100) / 100
    : null
  return { homeValue: effectiveValue, mortgageBalance, homeEquity }
}

// GET /api/networth — current net worth (Investments + Cash − Debts), records a
// snapshot for the current calendar month, and returns the monthly history.
export async function GET() {
  const { data: hh } = await supabaseAdmin.from('households').select('id').order('created_at').limit(1).maybeSingle()
  if (!hh) return NextResponse.json({ error: 'No household found' }, { status: 400 })

  // investments (Wealthsimple holdings) + cash/other (manual assets)
  const [{ data: holds }, { data: manual }, { data: prof }] = await Promise.all([
    supabaseAdmin.from('holdings').select('market_value_cad, book_value_cad, as_of'),
    supabaseAdmin.from('manual_assets').select('name, kind, value_cad'),
    supabaseAdmin.from('household_profile').select('data').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  const holdingsValue = (holds ?? []).reduce((s, h) => s + Number(h.market_value_cad), 0)
  const holdingsAsOf = (holds ?? []).reduce((mx, h) => (h.as_of && (h.as_of as string) > mx ? (h.as_of as string) : mx), '') || null
  const cashValue = (manual ?? []).reduce((s, a) => s + Number(a.value_cad), 0)
  const optionsValue = (manual ?? []).filter(isOptionsAsset).reduce((s, a) => s + Number(a.value_cad), 0)
  const liquidCashValue = cashValue - optionsValue

  // home equity (from Household profile, optional)
  const { homeValue, mortgageBalance, homeEquity } = extractHomeEquity(prof?.data)

  // real investment return = market − book (cost), from the uploaded holdings CSVs.
  // Only positions that carry a book value count, so the $ and % stay consistent.
  let withBookMkt = 0, withBookCost = 0
  for (const h of holds ?? []) {
    const cost = Number(h.book_value_cad) || 0
    if (cost > 0) { withBookMkt += Number(h.market_value_cad) || 0; withBookCost += cost }
  }
  const investGain = Math.round((withBookMkt - withBookCost) * 100) / 100
  const investCost = Math.round(withBookCost * 100) / 100
  const investReturnPct = withBookCost > 0 ? Math.round((investGain / withBookCost) * 1000) / 10 : null

  // debts remaining = amount − payments (category 'Debt Repayment', desc matches debt name)
  const { data: debts } = await supabaseAdmin.from('debts').select('name, amount')
  const pays = await fetchAllRows<any>('transactions', 'description, amount', (q) => q.eq('category', 'Debt Repayment'))
  const paidByName = new Map<string, number>()
  for (const p of pays ?? []) paidByName.set(norm(p.description), (paidByName.get(norm(p.description)) || 0) + Number(p.amount))
  const debtsRemaining = (debts ?? []).reduce((s, d) => s + Math.max(0, Number(d.amount) - (paidByName.get(norm(d.name)) || 0)), 0)

  const investments = Math.round((holdingsValue + cashValue) * 100) / 100
  const debtsTotal = Math.round(debtsRemaining * 100) / 100
  const netWorth = Math.round((holdingsValue + cashValue - debtsRemaining) * 100) / 100
  const liquidNetWorth = Math.round((holdingsValue + liquidCashValue - debtsRemaining) * 100) / 100
  const allInNetWorth = homeEquity != null ? Math.round((netWorth + homeEquity) * 100) / 100 : netWorth
  const month = serverMonth()

  // upsert this month's snapshot (keeps the current month live, freezes past months)
  await supabaseAdmin.from('net_worth_snapshots').upsert(
    { household_id: hh.id, month, investments, cash: Math.round(cashValue * 100) / 100, debts: debtsTotal, net_worth: netWorth },
    { onConflict: 'household_id,month' },
  )

  // Real monthly history — the 1-year Wealthsimple series (rebased to this app's
  // basis) plus the app's own ongoing snapshots.
  const { data: snaps } = await supabaseAdmin.from('net_worth_snapshots').select('month, net_worth, investments, cash, debts').order('month')
  const realHistory = (snaps ?? []).map((s) => {
    const snapNet = Math.round(Number(s.net_worth))
    const snapCash = Number(s.cash) || 0
    const snapOptions = optionsValue > 0 ? Math.min(snapCash, Math.max(0, snapCash - liquidCashValue)) : 0
    return {
      month: s.month as string,
      net: snapNet,
      liquidNet: Math.round(snapNet - snapOptions),
      allInNet: Math.round(snapNet + (homeEquity ?? 0)),
      investments: Math.round(Number(s.investments)),
      cash: Math.round(snapCash),
      debts: Math.round(Number(s.debts)),
      est: false,
    }
  })

  // Estimated pre-history: months BEFORE the earliest real snapshot, back to the
  // first transaction — so "All" truly reaches inception.
  let estimated: { month: string; net: number; liquidNet: number; allInNet: number; est: true }[] = []
  try {
    if (snaps && snaps.length) {
      const txns = await fetchAllRows<any>('transactions', 'type, amount, date, category')
      const rows = txns ?? []
      if (rows.length) {
        const flows = new Map<string, MonthlyFlow>()
        let earliestTx = '9999-99'
        for (const t of rows) {
          const m = (t.date as string).slice(0, 7)
          if (m < earliestTx) earliestTx = m
          if (!flows.has(m)) flows.set(m, { income: 0, expense: 0, savings: 0, debtRepay: 0 })
          const f = flows.get(m)!
          const amt = Number(t.amount) || 0
          if (t.type === 'income') f.income += amt
          else if (t.type === 'savings') f.savings += amt
          else if (t.type === 'expense') { f.expense += amt; if (t.category === 'Debt Repayment') f.debtRepay += amt }
        }
        const anchor = snaps[0] // earliest real snapshot
        const anchorMonth = anchor.month as string
        const anchorCash = Number(anchor.cash) || 0
        const anchorHoldings = (Number(anchor.investments) || Number(anchor.net_worth)) - anchorCash
        const anchorDebts = Number(anchor.debts) || 0
        if (earliestTx < anchorMonth) {
          const idxReturns = await indexMonthlyReturns()
          const rawEst = reconstructHistory({ startMonth: earliestTx, anchorMonth, anchorHoldings, anchorCash, anchorDebts, flows, idxReturns })
          estimated = rawEst.map((p) => ({
            ...p,
            liquidNet: p.net,
            allInNet: Math.round(p.net + (homeEquity ?? 0)),
          }))
        }
      }
    }
  } catch { /* estimate is best-effort */ }

  const history = [...estimated, ...realHistory]

  return NextResponse.json({
    month,
    holdingsValue: Math.round(holdingsValue * 100) / 100,
    holdingsAsOf,
    cashValue: Math.round(cashValue * 100) / 100,
    optionsValue: Math.round(optionsValue * 100) / 100,
    liquidCashValue: Math.round(liquidCashValue * 100) / 100,
    debts: debtsTotal,
    netWorth,
    liquidNetWorth,
    homeValue,
    mortgageBalance,
    homeEquity,
    allInNetWorth,
    investGain,
    investCost,
    investReturnPct,
    history,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
