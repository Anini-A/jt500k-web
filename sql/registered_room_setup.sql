-- Registered contribution room & CESG grant tracker (TFSA / RRSP / RESP)
create table if not exists public.registered_room (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  year int not null,
  owner text not null,
  account_type text not null check (account_type in ('TFSA', 'RRSP', 'RESP')),
  available_room numeric(12,2) not null default 0,
  manual_contributed numeric(12,2),
  notes text,
  updated_at timestamptz not null default now(),
  unique (household_id, year, owner, account_type)
);
create index if not exists idx_registered_room_household on public.registered_room(household_id, year);
alter table public.registered_room enable row level security;
