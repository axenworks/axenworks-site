-- Admin-only business tools (admin-business.html): suppliers, stock in storage, costs,
-- and what each shop product costs to make. Everything is readable and writable by admins only.

create table if not exists public.biz_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  supplies text,               -- what you buy from them
  website text,
  email text,
  phone text,
  lead_days integer,           -- usual days from ordering to arriving
  min_order text,              -- e.g. "100 boxes" or "£20"
  last_ordered date,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.biz_stock (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'Other',
  quantity numeric not null default 0,
  unit text not null default 'items',
  reorder_at numeric,          -- warn when quantity is at or below this
  location text,               -- where it is kept, e.g. "Shed shelf 2"
  unit_cost numeric,           -- £ per unit
  supplier_id uuid references public.biz_suppliers(id) on delete set null,
  notes text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.biz_costs (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null default current_date,
  description text not null,
  category text not null default 'Other',
  amount numeric(10,2) not null check (amount >= 0),
  supplier_id uuid references public.biz_suppliers(id) on delete set null,
  repeats text not null default 'none' check (repeats in ('none', 'monthly', 'yearly')),
  receipt_path text,           -- object path in the private business-receipts bucket
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists biz_costs_date_idx on public.biz_costs (spent_on desc);

-- One row per shop product id from shop/catalog.json.
create table if not exists public.biz_product_costs (
  product_id text primary key,
  grams numeric,               -- filament used per item
  minutes integer,             -- print time per item
  packaging numeric,           -- £ of box, bag, label, card
  extras numeric,              -- £ of anything else (seeds, coir, magnets…)
  notes text,
  updated_at timestamptz not null default now()
);

alter table public.biz_suppliers enable row level security;
alter table public.biz_stock enable row level security;
alter table public.biz_costs enable row level security;
alter table public.biz_product_costs enable row level security;
revoke all on public.biz_suppliers, public.biz_stock, public.biz_costs, public.biz_product_costs from anon;

create policy "Admins manage suppliers" on public.biz_suppliers for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage stock" on public.biz_stock for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage costs" on public.biz_costs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage product costs" on public.biz_product_costs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create index if not exists biz_stock_supplier_idx on public.biz_stock (supplier_id);
create index if not exists biz_costs_supplier_idx on public.biz_costs (supplier_id);

-- Private bucket for receipt photos and PDFs. 10 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('business-receipts', 'business-receipts', false, 10485760)
on conflict (id) do nothing;

create policy "Admins read receipts" on storage.objects for select to authenticated
  using (bucket_id = 'business-receipts' and (select public.is_admin()));
create policy "Admins upload receipts" on storage.objects for insert to authenticated
  with check (bucket_id = 'business-receipts' and (select public.is_admin()));
create policy "Admins update receipts" on storage.objects for update to authenticated
  using (bucket_id = 'business-receipts' and (select public.is_admin()));
create policy "Admins delete receipts" on storage.objects for delete to authenticated
  using (bucket_id = 'business-receipts' and (select public.is_admin()));
