-- Sinking funds (save-to-spend buckets)
-- Links a savings category (adds to fund) and an expense category (draws down fund).
create table if not exists public.sinking_funds (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  target_amount numeric(12,2) not null default 0,
  starting_balance numeric(12,2) not null default 0,
  save_category text,
  spend_category text,
  since_date date not null default '2026-01-01',
  created_at timestamptz not null default now(),
  unique (household_id, name)
);
create index if not exists idx_sinking_funds_household on public.sinking_funds(household_id);
alter table public.sinking_funds enable row level security;
