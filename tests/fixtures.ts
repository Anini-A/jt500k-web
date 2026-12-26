import type { AllocationPlanItem, AllocationStream, DebtBalance } from '../src/lib/allocations'

export const STREAMS: AllocationStream[] = [
  { id: 's1', key: 'jean_living', name: 'Jean Paycheque', owner: 'Jean', cadence: 'semi_monthly', default_amount: 2800, anchor_date: null, monthly_day: null, role: 'living', sort: 1, active: true },
  { id: 's2', key: 'henriette_goals', name: 'Henriette Paycheque', owner: 'Henriette', cadence: 'biweekly', default_amount: 1957.02, anchor_date: '2026-12-24', monthly_day: null, role: 'goals', sort: 2, active: true },
  { id: 's3', key: 'ccb', name: 'CCB (Noah RESP)', owner: 'Noah', cadence: 'monthly', default_amount: 334.67, anchor_date: null, monthly_day: 20, role: 'ccb', sort: 3, active: true },
]

export const PLAN: AllocationPlanItem[] = [
  // Bills Hub ($2,895.27/mo — includes Gym, Home Maint moved to HISA)
  { id: 'p1', phase: 'all', stream_key: 'household', name: 'Noah Daycare', category: 'Baby', bucket: 'Bills Hub', monthly_amount: 200, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 10, active: true, notes: null },
  { id: 'p2', phase: 'all', stream_key: 'household', name: 'Property Tax (TIPP)', category: 'Housing', bucket: 'Bills Hub', monthly_amount: 168, due_day: 1, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 11, active: true, notes: null },
  { id: 'p4', phase: 'all', stream_key: 'household', name: 'Koodo Mobile', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 39.20, due_day: 2, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 13, active: true, notes: null },
  { id: 'p5', phase: 'all', stream_key: 'household', name: 'Gym Membership', category: 'Health', bucket: 'Bills Hub', monthly_amount: 73, due_day: 3, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 14, active: true, notes: null },
  { id: 'p7', phase: 'all', stream_key: 'household', name: 'Internet (Shaw)', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 56, due_day: 6, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 20, active: true, notes: null },
  { id: 'p8', phase: 'all', stream_key: 'household', name: 'Term Insurance (PolicyMe)', category: 'Health', bucket: 'Bills Hub', monthly_amount: 65.55, due_day: 8, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 21, active: true, notes: null },
  { id: 'p9', phase: 'all', stream_key: 'household', name: 'Manitoba Hydro', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 270, due_day: 8, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 22, active: true, notes: null },
  { id: 'p11', phase: 'all', stream_key: 'household', name: 'Mortgage', category: 'Housing', bucket: 'Bills Hub', monthly_amount: 1340, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 30, active: true, notes: null },
  { id: 'p12', phase: 'all', stream_key: 'household', name: 'Home Insurance', category: 'Housing', bucket: 'Bills Hub', monthly_amount: 123.74, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 31, active: true, notes: null },
  { id: 'p13', phase: 'all', stream_key: 'household', name: 'Water Bill', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 150, due_day: 15, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 32, active: true, notes: null },
  { id: 'p14', phase: 'all', stream_key: 'household', name: 'Fido Mobile', category: 'Utilities', bucket: 'Bills Hub', monthly_amount: 109.78, due_day: 20, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 33, active: true, notes: null },
  { id: 'p19', phase: 'all', stream_key: 'household', name: 'Noah Expenses', category: 'Baby', bucket: 'Bills Hub', monthly_amount: 300, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 60, active: true, notes: null },
  // Food Account ($1,200/mo)
  { id: 'p16', phase: 'all', stream_key: 'household', name: 'Groceries', category: 'Food', bucket: 'Food Account', monthly_amount: 1000, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 40, active: true, notes: null },
  { id: 'p17', phase: 'all', stream_key: 'household', name: 'Eating Out', category: 'Food', bucket: 'Food Account', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 41, active: true, notes: null },
  // Car Account ($400/mo)
  { id: 'p15', phase: 'all', stream_key: 'household', name: 'MPI Car Insurance', category: 'Transportation', bucket: 'Car Account', monthly_amount: 187.22, due_day: 22, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 34, active: true, notes: null },
  { id: 'p15b', phase: 'all', stream_key: 'household', name: 'Gas & Car Upkeep', category: 'Transportation', bucket: 'Car Account', monthly_amount: 162.78, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 51, active: true, notes: null },
  { id: 'p18', phase: 'all', stream_key: 'household', name: 'Uber', category: 'Transportation', bucket: 'Car Account', monthly_amount: 50, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 52, active: true, notes: null },
  // HF Personal ($460/mo)
  { id: 'p10b', phase: 'all', stream_key: 'household', name: 'RBC Monthly Fee (HF)', category: 'Utilities', bucket: 'HF Personal', monthly_amount: 10, due_day: 9, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 24, active: true, notes: null },
  { id: 'p21', phase: 'all', stream_key: 'household', name: 'Fun Money - Henriette', category: 'Fun Money', bucket: 'HF Personal', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 71, active: true, notes: null },
  { id: 'p22', phase: 'all', stream_key: 'household', name: 'HF Personal Care', category: 'Personal', bucket: 'HF Personal', monthly_amount: 250, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 80, active: true, notes: null },
  // AJ Personal ($210/mo)
  { id: 'p10a', phase: 'all', stream_key: 'household', name: 'RBC Monthly Fee (AJ)', category: 'Utilities', bucket: 'AJ Personal', monthly_amount: 10, due_day: 9, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 23, active: true, notes: null },
  { id: 'p20', phase: 'all', stream_key: 'household', name: 'Fun Money - Jean', category: 'Fun Money', bucket: 'AJ Personal', monthly_amount: 200, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 70, active: true, notes: null },
  // Paycheque Hub ($30/mo — stays in joint landing account)
  { id: 'p6', phase: 'all', stream_key: 'household', name: 'Subs (Netflix, Gmail, iCloud)', category: 'Subscriptions', bucket: 'Paycheque Hub', monthly_amount: 30, due_day: 5, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 15, active: true, notes: null },
  // Dedicated HISA ($500/mo — $400 Emergency Buffer + $100 Home Maintenance)
  { id: 'p3', phase: 'all', stream_key: 'household', name: 'Housing / Maintenance', category: 'Housing', bucket: 'HISA', monthly_amount: 100, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-home', linked_registered: null, sort: 12, active: true, notes: null },
  { id: 'p23', phase: 'all', stream_key: 'household', name: 'Emergency Buffer', category: 'Emergency fund', bucket: 'HISA', monthly_amount: 400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-emerg', linked_registered: null, sort: 90, active: true, notes: null },
  // Phase 1 Debt items
  { id: 'p24a', phase: 'phase1', stream_key: 'household', name: 'RBC Loan (1 of 2)', category: 'Debt Repayment', bucket: 'RBC Loan', monthly_amount: 141, due_day: 2, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: 'HF RBC Loan - Dad support', linked_fund_id: null, linked_registered: null, sort: 100, active: true, notes: null },
  { id: 'p24b', phase: 'phase1', stream_key: 'household', name: 'RBC Loan (2 of 2)', category: 'Debt Repayment', bucket: 'RBC Loan', monthly_amount: 141, due_day: 17, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: 'HF RBC Loan - Dad support', linked_fund_id: null, linked_registered: null, sort: 101, active: true, notes: null },
  { id: 'p25', phase: 'phase1', stream_key: 'household', name: 'Land Jacqueville 🇨🇮', category: 'Debt Repayment', bucket: 'Land Jacqueville 🇨🇮', monthly_amount: 600, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: 'JH Margin - Land purchase Jacqueville 🇨🇮', linked_fund_id: null, linked_registered: null, sort: 102, active: true, notes: null },
  { id: 'p25b', phase: 'phase1', stream_key: 'household', name: 'Debt Snowball', category: 'Debt Repayment', bucket: 'JH Margin', monthly_amount: 2936.77, due_day: null, split_rule: 'debt_snowball', cycle_1_amount: null, linked_debt_name: '*snowball*', linked_fund_id: null, linked_registered: null, sort: 103, active: true, notes: null },
  // Phase 2 Wealth items
  { id: 'p27', phase: 'phase2', stream_key: 'household', name: 'HF TFSA', category: 'HF Saving', bucket: 'TFSA', monthly_amount: 1400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 110, active: true, notes: null },
  { id: 'p28', phase: 'phase2', stream_key: 'household', name: 'JL TFSA', category: 'JA Saving', bucket: 'TFSA', monthly_amount: 1400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 111, active: true, notes: null },
  { id: 'p29', phase: 'phase2', stream_key: 'household', name: 'Travel Saving', category: 'Vacation Saving', bucket: 'Travel Saving', monthly_amount: 400, due_day: null, split_rule: 'auto', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: null, sort: 112, active: true, notes: null },
  { id: 'p30', phase: 'phase2', stream_key: 'household', name: 'HISA Surge', category: 'Emergency fund', bucket: 'HISA', monthly_amount: 736.77, due_day: null, split_rule: 'flex_remainder', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: 'f-emerg', linked_registered: null, sort: 113, active: true, notes: null },
  // CCB
  { id: 'p26', phase: 'all', stream_key: 'ccb', name: 'Noah RESP (CCB)', category: 'AN Saving', bucket: 'Noah RESP', monthly_amount: 334.67, due_day: 20, split_rule: 'monthly', cycle_1_amount: null, linked_debt_name: null, linked_fund_id: null, linked_registered: 'Noah:RESP', sort: 120, active: true, notes: null },
]

export const LIVE_DEBTS: DebtBalance[] = [
  { name: 'HF RBC Loan - Dad support', remaining: 789.34 },
  { name: 'JH Margin - Marcelle computer', remaining: 442.76 },
  { name: 'JH Margin - Land purchase Jacqueville 🇨🇮', remaining: 3722.00 },
  { name: 'JH Margin - Landscaping', remaining: 5200.85 },
  { name: 'JH Margin - HF dad support', remaining: 7800.00 },
]
