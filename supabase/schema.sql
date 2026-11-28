-- The Daily Bites & Sips: storage for orders, prices and product photos.
-- Run this once in Supabase: SQL Editor → New query → paste → Run.
-- It is safe to run again.

-- Customer orders (the full order is kept in `data`).
create table if not exists public.orders (
  number          text primary key,
  idempotency_key text unique,
  data            jsonb not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Prices and photo choices made on the admin page.
create table if not exists public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- Lock both tables: with row level security on and no policies, only the
-- server (using the service_role key) can read or write them. Customer
-- details are never reachable with the public anon key.
alter table public.orders enable row level security;
alter table public.settings enable row level security;

-- Private bucket for photos uploaded on the admin page. The website serves
-- them itself, so the bucket does not need to be public.
insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', false)
on conflict (id) do nothing;
