-- Materials and colours shown in the shop (managed in admin-shop.html), and custom print requests.

-- Materials, e.g. PETG. Hiding a material hides all of its colours.
create table if not exists public.shop_materials (
  id text primary key check (id ~ '^[a-z0-9-]{1,30}$'),
  name text not null,
  description text,
  shown boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

-- Colours, each printed in one material. Ids match shop/catalog.json so existing baskets keep working.
create table if not exists public.shop_colours (
  id text primary key check (id ~ '^[a-z0-9-]{1,30}$'),
  name text not null,
  hex text not null check (hex ~ '^#[0-9a-fA-F]{6}$'),
  material_id text not null references public.shop_materials(id) on update cascade,
  shown boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists shop_colours_material_idx on public.shop_colours (material_id);

alter table public.shop_materials enable row level security;
alter table public.shop_colours enable row level security;
-- Anyone can read what is shown; admins see and change everything.
create policy "Shown materials are public" on public.shop_materials for select to anon, authenticated using (shown);
create policy "Shown colours are public" on public.shop_colours for select to anon, authenticated
  using (shown and exists (select 1 from public.shop_materials m where m.id = material_id and m.shown));
create policy "Admins manage materials" on public.shop_materials for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage colours" on public.shop_colours for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select on public.shop_materials, public.shop_colours to anon;

insert into public.shop_materials (id, name, description, sort) values
  ('petg', 'PETG', 'Tough and slightly flexible, and copes with warmth and damp.', 1),
  ('petg-matte', 'PETG Matte', 'The same tough PETG with a soft, non-shiny finish.', 2)
on conflict (id) do nothing;
insert into public.shop_colours (id, name, hex, material_id, sort) values
  ('black', 'Black', '#111112', 'petg', 1), ('orange', 'Orange', '#FF671F', 'petg', 2), ('red', 'Red', '#D6001C', 'petg', 3),
  ('yellow', 'Yellow', '#FCE300', 'petg', 4), ('green', 'Green', '#009639', 'petg', 5), ('white', 'White', '#FFFFFF', 'petg', 6),
  ('blue', 'Blue', '#001489', 'petg', 7), ('matte', 'Matte black', '#1b1b1c', 'petg-matte', 8)
on conflict (id) do nothing;

-- Custom print requests: design-and-print, print-my-file, and material/colour requests.
-- Written only by the custom-request function; admins read and update them.
create table if not exists public.custom_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  kind text not null check (kind in ('design', 'file', 'material')),
  status text not null default 'new' check (status in ('new', 'quoted', 'paid', 'making', 'dispatched', 'declined', 'cancelled')),
  name text not null,
  email text not null,
  details text not null,
  size text,
  quantity integer not null default 1 check (quantity between 1 and 500),
  material_id text,
  colour_id text,
  wanted text,                    -- material/colour requests: what they asked for
  files jsonb not null default '[]',  -- [{ path, name, size }] in the private custom-uploads bucket
  quote_pence integer check (quote_pence is null or quote_pence between 100 and 500000),
  quote_note text,
  quoted_at timestamptz,
  checkout_url text,
  stripe_session_id text,
  paid_at timestamptz,
  address jsonb,
  tracking text,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists custom_requests_created_idx on public.custom_requests (created_at desc);
create index if not exists custom_requests_email_idx on public.custom_requests (lower(email), created_at desc);
alter table public.custom_requests enable row level security;
revoke all on public.custom_requests from anon;
create policy "Admins read custom requests" on public.custom_requests for select to authenticated using ((select public.is_admin()));
create policy "Admins update custom requests" on public.custom_requests for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Private bucket for customers' model files, sketches and photos. 50 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('custom-uploads', 'custom-uploads', false, 52428800)
on conflict (id) do nothing;
create policy "Admins read custom uploads" on storage.objects for select to authenticated
  using (bucket_id = 'custom-uploads' and (select public.is_admin()));
create policy "Admins delete custom uploads" on storage.objects for delete to authenticated
  using (bucket_id = 'custom-uploads' and (select public.is_admin()));

-- Email and payment bookkeeping for custom requests.
alter table public.custom_requests add column if not exists submitted_at timestamptz,
  add column if not exists payment_link_id text, add column if not exists dispatch_emailed_at timestamptz;
