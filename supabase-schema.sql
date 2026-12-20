-- Journey to 500K — Database schema
-- Run this ONCE in the Supabase SQL Editor:
--   Supabase dashboard → SQL Editor → New query → paste all of this → Run

create extension if not exists "pgcrypto";

-- Households (one per family)
create table if not exists households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

-- Savings goal target (editable in Settings). Safe to run repeatedly.
alter table households add column if not exists goal_amount numeric not null default 500000;

-- Users within a household
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

-- Categories (income / expense / savings)
create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  type text not null check (type in ('income','expense','savings')),
  color text,
  icon text,
  created_at timestamptz not null default now(),
  unique (household_id, name)
);

-- Transactions
create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  category_id uuid references categories(id) on delete set null,
  date date not null,
  description text,
  category text,                 -- denormalized category name (handy for display)
  type text not null check (type in ('income','expense','savings')),
  amount numeric(12,2) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_tx_household on transactions(household_id);
create index if not exists idx_tx_date on transactions(date);
create index if not exists idx_tx_type on transactions(type);

-- Row Level Security: lock the tables down. The app's server (API routes)
-- uses the service-role key, which bypasses RLS. No public/anon access.
alter table households   enable row level security;
alter table users        enable row level security;
alter table categories   enable row level security;
alter table transactions enable row level security;

-- Debts (for the dashboard Debt Management tab). A "Debt Repayment"
-- transaction counts toward a debt when its description matches the debt name.
create table if not exists debts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  amount numeric(12,2) not null,
  created_at timestamptz not null default now(),
  unique (household_id, name)
);
alter table debts enable row level security;

-- Budget line items (dashboard Budget tab). Each has a category; the tracker
-- rolls them up into per-category "envelopes" vs current-month actual spending.
create table if not exists budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  category text not null,
  amount numeric(12,2) not null,
  created_at timestamptz not null default now()
);
alter table budgets enable row level security;

-- Investment holdings (Investments tab). Keyed on account_number+symbol so
-- re-uploads and a spouse's joint accounts dedupe (counted once).
create table if not exists holdings (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner text not null,               -- Jean | Henriette | Joint | Noah
  account_type text not null,        -- TFSA, RRSP, RESP, LIRA, Crypto, Group TFSA
  account_number text not null,
  symbol text not null,
  name text,
  currency text,
  quantity numeric,
  market_price numeric,
  book_value_cad numeric,
  market_value_cad numeric,
  as_of date,
  created_at timestamptz not null default now(),
  unique (household_id, account_number, symbol)
);
alter table holdings enable row level security;

-- Manually-added assets (stock options, chequing, etc.) that also count toward AUM.
create table if not exists manual_assets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner text not null,
  name text not null,
  kind text,
  value_cad numeric(12,2) not null,
  created_at timestamptz not null default now()
);
alter table manual_assets enable row level security;

-- Monthly net-worth snapshots (Investments + Cash − Debts) for the trend line.
create table if not exists net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  month text not null,          -- YYYY-MM
  investments numeric,          -- holdings + manual assets
  cash numeric,                 -- (kept for future split; currently folded into investments)
  debts numeric,
  net_worth numeric,
  created_at timestamptz not null default now(),
  unique (household_id, month)
);
alter table net_worth_snapshots enable row level security;

-- Recurring transaction templates (rent, subs, paychecks…) for one-click monthly logging.
create table if not exists recurring (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  type text not null,
  category text not null,
  amount numeric(12,2) not null,
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table recurring enable row level security;

-- Household KYC profile (members, home, insurance, estate, ground rules, goals)
create table if not exists household_profile (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references households(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now(),
  unique(household_id)
);
alter table household_profile enable row level security;

-- Sinking funds (save-to-spend buckets)
create table if not exists sinking_funds (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  target_amount numeric(12,2) not null default 0,
  starting_balance numeric(12,2) not null default 0,
  save_category text,
  spend_category text,
  since_date date not null default '2026-01-01',
  created_at timestamptz not null default now(),
  unique (household_id, name)
);
create index if not exists idx_sinking_funds_household on sinking_funds(household_id);
alter table sinking_funds enable row level security;

-- Registered contribution room & CESG grant tracker (TFSA / RRSP / RESP)
create table if not exists registered_room (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  year int not null,
  owner text not null,
  account_type text not null check (account_type in ('TFSA', 'RRSP', 'RESP')),
  available_room numeric(12,2) not null default 0,
  manual_contributed numeric(12,2),
  notes text,
  updated_at timestamptz not null default now(),
  unique (household_id, year, owner, account_type)
);
create index if not exists idx_registered_room_household on registered_room(household_id, year);
alter table registered_room enable row level security;
