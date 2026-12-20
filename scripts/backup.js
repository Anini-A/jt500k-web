/*
 * Full backup of the JT500K database to a dated JSON file.
 * Run:  node scripts/backup.js        (writes ./backups/jt500k-backup-YYYY-MM-DD.json)
 */
const fs = require('fs')
const path = require('path')
fs.readFileSync(path.join(__dirname, '..', '.env.local'), 'utf8').split('\n').forEach((l) => {
  const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) process.env[m[1]] = m[2].trim()
})
const { createClient } = require('@supabase/supabase-js')
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const PAGE_SIZE = 1000
const TABLES = [
  { name: 'households', orderBy: ['id'] },
  { name: 'users', orderBy: ['id'] },
  { name: 'categories', orderBy: ['id'] },
  { name: 'transactions', orderBy: ['id'] },
  { name: 'budgets', orderBy: ['id'] },
  { name: 'category_budgets', orderBy: ['id'] },
  { name: 'debts', orderBy: ['id'] },
  { name: 'holdings', orderBy: ['id'] },
  { name: 'manual_assets', orderBy: ['id'] },
  { name: 'net_worth_snapshots', orderBy: ['id'] },
  { name: 'recurring', orderBy: ['id'] },
  { name: 'household_profile', orderBy: ['id'] },
  { name: 'bills', orderBy: ['id'] },
  { name: 'bill_settings', orderBy: ['household_id'] },
  { name: 'bill_accounts', orderBy: ['id'] },
  { name: 'cards', orderBy: ['id'] },
  { name: 'import_drafts', orderBy: ['id'] },
  { name: 'dismissed_notifs', orderBy: ['household_id', 'notif_id'] },
  { name: 'sinking_funds', orderBy: ['id'] },
  { name: 'registered_room', orderBy: ['id'] },
]

async function fetchAll(table, orderBy) {
  const all = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let q = sb.from(table).select('*')
    for (const col of orderBy) q = q.order(col, { ascending: true })
    const { data, error } = await q.range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`${table}: ${error.message}`)
    const page = data || []
    all.push(...page)
    if (page.length < PAGE_SIZE) return all
  }
}

async function main() {
  const out = { app: 'jt500k', version: 2, exportedAt: new Date().toISOString(), counts: {} }
  for (const { name, orderBy } of TABLES) {
    const data = await fetchAll(name, orderBy)
    out[name] = data
    out.counts[name] = data.length
  }
  const dir = path.join(__dirname, '..', 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `jt500k-backup-${new Date().toISOString().slice(0, 10)}.json`)
  fs.writeFileSync(file, JSON.stringify(out))
  console.log('✅ Backup written:', file)
  console.log('   ', Object.entries(out.counts).map(([k, v]) => `${k}:${v}`).join(' · '))
  console.log('   size:', (fs.statSync(file).size / 1024).toFixed(0) + ' KB')
}
main().catch((e) => { console.error(e); process.exit(1) })
