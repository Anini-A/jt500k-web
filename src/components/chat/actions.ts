import { today } from '@/lib/date'

// resolve a bill-account by name (falls back to the only account if there's one)
async function findBillAccount(nameLike: string) {
  const d = await (await fetch('/api/bill-accounts')).json().catch(() => ({}))
  const accs: any[] = d?.accounts || []
  const want = String(nameLike || '').trim().toLowerCase()
  return accs.find((x) => String(x.name).trim().toLowerCase() === want)
    || accs.find((x) => String(x.name).trim().toLowerCase().includes(want))
    || (accs.length === 1 ? accs[0] : null)
}

// Execute a confirmed action against the existing write endpoints.
export async function runChatAction(name: string, a: any) {
  const j = (url: string, method: string, body?: any) =>
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  switch (name) {
    case 'add_transaction': return j('/api/transactions', 'POST', { date: a.date || today(), type: a.type, category: a.category, amount: Number(a.amount), description: a.description })
    case 'edit_transaction': return j('/api/transactions', 'PATCH', a)
    case 'delete_transaction': return fetch(`/api/transactions?id=${a.id}`, { method: 'DELETE' })
    case 'add_budget_item': return j('/api/budgets', 'POST', { name: a.name, category: a.category, amount: Number(a.amount) })
    case 'edit_budget_item': return j('/api/budgets', 'PATCH', a)
    case 'delete_budget_item': return fetch(`/api/budgets?id=${a.id}`, { method: 'DELETE' })
    case 'add_recurring': return j('/api/recurring', 'POST', { name: a.name, type: a.type, category: a.category, amount: Number(a.amount), description: a.description })
    case 'edit_recurring': return j('/api/recurring', 'PATCH', a)
    case 'log_recurring': {
      const date = a.date || today()
      const list = await (await fetch('/api/recurring')).json()
      const ids = new Set((a.ids || []).map(String))
      const chosen = (Array.isArray(list) ? list : []).filter((r: any) => ids.has(String(r.id)) && r.active)
      if (!chosen.length) throw new Error('no matching recurring items found')
      return j('/api/transactions', 'POST', chosen.map((r: any) => ({ date, type: r.type, category: r.category, amount: Number(r.amount), description: r.description || r.name })))
    }
    case 'set_goal': return j('/api/settings', 'PUT', { goalAmount: Number(a.amount) })
    case 'add_debt': return j('/api/debts', 'POST', { name: a.name, amount: Number(a.amount) })
    case 'edit_debt': return j('/api/debts', 'PATCH', a)
    case 'delete_debt': return fetch(`/api/debts?id=${a.id}`, { method: 'DELETE' })
    case 'delete_recurring': return fetch(`/api/recurring?id=${a.id}`, { method: 'DELETE' })
    case 'refresh_prices': return fetch('/api/holdings/refresh', { method: 'POST' })
    case 'set_bill_balance': {
      const acc = await findBillAccount(a.account)
      if (!acc) throw new Error(`no bill account called "${a.account}"`)
      return j('/api/bill-accounts', 'PATCH', { id: acc.id, current_balance: Number(a.current_balance), balance_as_of: a.balance_as_of, buffer: a.buffer })
    }
    case 'add_bill': {
      const acc = await findBillAccount(a.account)
      if (!acc) throw new Error(`no bill account called "${a.account}"`)
      return j('/api/bills', 'POST', { account_id: acc.id, name: a.name, day: a.day, amount: Number(a.amount), quarterly: !!a.quarterly, next_due: a.next_due })
    }
    case 'edit_bill': return j('/api/bills', 'PATCH', a)
    case 'delete_bill': return fetch(`/api/bills?id=${a.id}`, { method: 'DELETE' })
    case 'update_household_item': {
      const prof = await (await fetch('/api/profile')).json()
      const sections = prof?.sections || []
      const want = String(a.label || '').trim().toLowerCase()
      let hit: any = null
      for (const s of sections) for (const it of (s.items || [])) {
        if (String(it.label || '').trim().toLowerCase() === want) { hit = it; break }
      }
      if (!hit) throw new Error(`no household item called "${a.label}"`)
      if (a.status) hit.status = a.status
      if (a.value != null) hit.value = a.value
      return j('/api/profile', 'PUT', prof)
    }
    default: throw new Error('Unknown action')
  }
}
