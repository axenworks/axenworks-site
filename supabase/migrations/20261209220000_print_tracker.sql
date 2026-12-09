-- Admin-only 3D printer tracker: filament spools, print log and stored model files.
-- Everything is readable and writable by admins only (public.is_admin()).

create table if not exists public.filament_spools (
  id uuid primary key default gen_random_uuid(),
  brand text,
  material text,
  colour text,
  hex text,
  total_g numeric not null default 1000,
  remaining_g numeric not null default 1000,
  cost numeric,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.print_models (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  url text,
  notes text,
  file_path text,            -- object path in the private print-models bucket
  file_name text,
  file_size bigint,
  created_at timestamptz not null default now()
);

create table if not exists public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  model_id uuid references public.print_models(id) on delete set null,
  spool_id uuid references public.filament_spools(id) on delete set null,
  grams numeric not null default 0,
  minutes integer not null default 0,
  status text not null default 'success' check (status in ('success', 'failed', 'printing')),
  printed_on date not null default current_date,
  notes text,
  photo_path text,
  created_at timestamptz not null default now()
);
create index if not exists print_jobs_date_idx on public.print_jobs (printed_on desc, created_at desc);

alter table public.filament_spools enable row level security;
alter table public.print_models enable row level security;
alter table public.print_jobs enable row level security;
revoke all on public.filament_spools, public.print_models, public.print_jobs from anon;

create policy "Admins manage spools" on public.filament_spools for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage models" on public.print_models for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage print jobs" on public.print_jobs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Private bucket for model files (STL, 3MF…) and print photos. 50 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('print-models', 'print-models', false, 52428800)
on conflict (id) do nothing;

create policy "Admins read print files" on storage.objects for select to authenticated
  using (bucket_id = 'print-models' and (select public.is_admin()));
create policy "Admins upload print files" on storage.objects for insert to authenticated
  with check (bucket_id = 'print-models' and (select public.is_admin()));
create policy "Admins update print files" on storage.objects for update to authenticated
  using (bucket_id = 'print-models' and (select public.is_admin()));
create policy "Admins delete print files" on storage.objects for delete to authenticated
  using (bucket_id = 'print-models' and (select public.is_admin()));
