-- Full review, 29 December 2026: abuse limits, error log, holiday mode, routines, saved replies, reminders.
-- Safe to run twice. Nothing here removes data.

-- 1. How often one visitor may use the public forms and checkout. Only a scrambled (hashed) address is kept, for 2 days.
create table if not exists public.rate_events (
  id bigint generated always as identity primary key,
  kind text not null check (length(kind) <= 40),
  ip_hash text not null check (length(ip_hash) <= 64),
  created_at timestamptz not null default now()
);
create index if not exists rate_events_kind_idx on public.rate_events (kind, created_at desc);
alter table public.rate_events enable row level security;
revoke all on public.rate_events from anon, authenticated;

-- 2. Problems worth knowing about (checkout, payments, emails).
create table if not exists public.error_log (
  id bigint generated always as identity primary key,
  place text not null check (length(place) <= 60),
  message text not null check (length(message) <= 1000),
  emailed boolean not null default false,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists error_log_created_idx on public.error_log (created_at desc);
alter table public.error_log enable row level security;
revoke all on public.error_log from anon, authenticated;
grant select on public.error_log to authenticated;
grant update (seen) on public.error_log to authenticated;
drop policy if exists "Admins read problems" on public.error_log;
create policy "Admins read problems" on public.error_log for select to authenticated using ((select public.is_admin()));
drop policy if exists "Admins tick off problems" on public.error_log;
create policy "Admins tick off problems" on public.error_log for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- 3. Routines (checklists) and saved replies.
create table if not exists public.biz_routines (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 160),
  every text not null default 'week' check (every in ('day','week','month','quarter','year')),
  last_done date,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.biz_replies (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 4000),
  sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.biz_routines enable row level security;
alter table public.biz_replies enable row level security;
revoke all on public.biz_routines, public.biz_replies from anon;
revoke truncate, trigger, references on public.biz_routines, public.biz_replies from authenticated;
grant select, insert, update, delete on public.biz_routines, public.biz_replies to authenticated;
drop policy if exists "Admins manage routines" on public.biz_routines;
create policy "Admins manage routines" on public.biz_routines for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "Admins manage replies" on public.biz_replies;
create policy "Admins manage replies" on public.biz_replies for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

insert into public.biz_routines (title, every, sort)
select * from (values
  ('Check the print queue and start the next plate', 'day', 1),
  ('Pack finished orders and post them', 'day', 2),
  ('Reply to support@ emails and custom requests', 'day', 3),
  ('Count filament, boxes, seeds and pellets', 'week', 4),
  ('Schedule next week''s posts', 'week', 5),
  ('Log costs and receipts', 'month', 6),
  ('Download a backup of the database', 'month', 7),
  ('Drop products and colours that don''t sell', 'quarter', 8),
  ('Renew the ICO data protection fee', 'year', 9)
) v(title, every, sort)
where not exists (select 1 from public.biz_routines);

insert into public.biz_replies (title, body, sort)
select * from (values
  ('Where is my order?', E'Hi [name],\n\nThanks for getting in touch. Your order [ref] is [being printed / on its way]. [Tracking number: ...]\n\nEverything is made to order, so it leaves us within the time shown when you ordered. I''ll email you as soon as it''s posted.\n\nFreddie\nAxencraft', 1),
  ('Your order is delayed', E'Hi [name],\n\nI''m sorry, your order [ref] is going to be late because [reason]. I now expect to post it by [date].\n\nIf you''d rather not wait, reply to this email and I''ll cancel it and refund you in full.\n\nFreddie\nAxencraft', 2),
  ('Something arrived damaged', E'Hi [name],\n\nI''m sorry your order arrived like that. Could you reply with a photo? I''ll then send a replacement or refund you, whichever you prefer.\n\nFreddie\nAxencraft', 3),
  ('I can''t print that file (rights)', E'Hi [name],\n\nThanks for sending your file. I can''t print this one because it looks like it uses someone else''s design, character or brand, and I''d need the owner''s permission.\n\nI''d be happy to design something original for you instead. Tell me what you need it for and I''ll send you a price.\n\nFreddie\nAxencraft', 4)
) v(title, body, sort)
where not exists (select 1 from public.biz_replies);

-- 4. Holiday mode. Visitors may only learn whether the shop is open and when it's back.
insert into public.app_settings (key, value) values
  ('holiday', '{"on": false, "back": null}'::jsonb),
  ('discounts_on', 'false'::jsonb),
  ('low_alerted', '[]'::jsonb),
  ('feed_key', to_jsonb(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')))
on conflict (key) do nothing;

create or replace function public.public_shop_status()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'open', coalesce((select value #>> '{}' from public.app_settings where key = 'shop_open'), 'true') <> 'false',
    'holiday', coalesce((select (value ->> 'on')::boolean from public.app_settings where key = 'holiday'), false),
    'back', (select value ->> 'back' from public.app_settings where key = 'holiday'));
$$;
revoke all on function public.public_shop_status() from public;
grant execute on function public.public_shop_status() to anon, authenticated, service_role;

-- 5. One reminder for people who paid but didn't finish the questionnaire.
alter table public.projects add column if not exists reminded_at timestamptz;

-- 6. Lookups that were missing an index.
create index if not exists print_jobs_model_idx on public.print_jobs (model_id);
create index if not exists print_jobs_spool_idx on public.print_jobs (spool_id);

-- 7. Monday summary (07:41) and a daily low-stock check (08:11). Times are UTC.
select cron.schedule('owner-monday', '41 7 * * 1', $job$
  select net.http_post(
    url := 'https://cvkgnrrskoptdtojcwvz.supabase.co/functions/v1/owner-feed',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select value#>>'{}' from public.app_settings where key='cron_secret')),
    body := '{"action":"monday"}'::jsonb);
$job$);
select cron.schedule('owner-stock', '11 8 * * *', $job$
  select net.http_post(
    url := 'https://cvkgnrrskoptdtojcwvz.supabase.co/functions/v1/owner-feed',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select value#>>'{}' from public.app_settings where key='cron_secret')),
    body := '{"action":"stock"}'::jsonb);
$job$);
