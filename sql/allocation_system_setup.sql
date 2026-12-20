-- Allocation-First System (2027+) Setup
-- Preserves all <= 2026-12-31 transactions as historical record.
-- Enables zero-logging payday transfer recipes, debt snowball waterfall,
-- sinking fund reserve ledger, and Phase 1 -> Phase 2 wealth surge.

alter table public.households
  add column if not exists allocation_phase text not null default 'phase1'
  check (allocation_phase in ('phase1', 'phase2'));

alter table public.households
  add column if not exists allocation_start_month text not null default '2027-01';

-- 1. Income Streams (Jean semi-monthly, Henriette biweekly, CCB monthly)
create table if not exists public.allocation_streams (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  key text not null,
  name text not null,
  owner text not null,
  cadence text not null check (cadence in ('semi_monthly', 'biweekly', 'monthly')),
  default_amount numeric(12,2) not null,
  anchor_date date,
  monthly_day int check (monthly_day is null or (monthly_day >= 1 and monthly_day <= 31)),
  role text not null check (role in ('living', 'goals', 'ccb')),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (household_id, key)
);
create index if not exists idx_allocation_streams_household
  on public.allocation_streams(household_id);
alter table public.allocation_streams enable row level security;

-- 2. Master Allocation Plan Items (Phase 1 / Phase 2 / All)
create table if not exists public.allocation_plan_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  phase text not null default 'all' check (phase in ('all', 'phase1', 'phase2')),
  stream_key text not null default 'jean_living',
  name text not null,
  category text not null,
  bucket text not null,
  monthly_amount numeric(12,2) not null default 0,
  due_day int check (due_day is null or (due_day >= 1 and due_day <= 31)),
  split_rule text not null default 'auto'
    check (split_rule in ('auto', '50_50', 'cycle_1', 'cycle_2', 'custom_c1', 'flex_remainder', 'debt_snowball', 'monthly')),
  cycle_1_amount numeric(12,2),
  linked_debt_name text,
  linked_fund_id uuid references public.sinking_funds(id) on delete set null,
  linked_registered text,
  sort int not null default 0,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists idx_allocation_plan_items_household
  on public.allocation_plan_items(household_id);
create index if not exists idx_allocation_plan_items_stream
  on public.allocation_plan_items(household_id, stream_key, active);
alter table public.allocation_plan_items enable row level security;

-- 3. Confirmed Payday Runs (replaces daily transaction logging for 2027+)
create table if not exists public.payday_runs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  month text not null,
  cycle_key text not null,
  stream_key text not null,
  pay_date date not null,
  actual_income numeric(12,2) not null,
  status text not null default 'funded' check (status in ('draft', 'funded')),
  transfers jsonb not null default '[]'::jsonb,
  notes text,
  confirmed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (household_id, month, cycle_key)
);
create index if not exists idx_payday_runs_household_month
  on public.payday_runs(household_id, month);
alter table public.payday_runs enable row level security;

-- 4. Reserve Entries (sinking fund deposits from paydays & manual draws)
create table if not exists public.reserve_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  fund_id uuid not null references public.sinking_funds(id) on delete cascade,
  entry_date date not null default current_date,
  kind text not null check (kind in ('add', 'spend')),
  amount numeric(12,2) not null check (amount > 0),
  note text,
  payday_run_id uuid references public.payday_runs(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists idx_reserve_entries_household
  on public.reserve_entries(household_id);
create index if not exists idx_reserve_entries_fund_date
  on public.reserve_entries(fund_id, entry_date desc);
create index if not exists idx_reserve_entries_run
  on public.reserve_entries(payday_run_id);
alter table public.reserve_entries enable row level security;
