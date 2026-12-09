-- Security sweep, December 2026.

-- 1. Customers could set their own ai_credits (free paid AI edits) and the "already emailed"
--    markers while their project was a draft. Only the server (and admins, for credits) may.
create or replace function public.projects_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    new.submitted_at := now();
  end if;
  if coalesce(auth.role(), '') <> 'service_role' then
    new.notified_at := case when tg_op = 'INSERT' then null else old.notified_at end;
    new.went_live_at := case when tg_op = 'INSERT' then null else old.went_live_at end;
    new.built_at := case when tg_op = 'INSERT' then null else old.built_at end;
    new.preview_emailed_at := case when tg_op = 'INSERT' then null else old.preview_emailed_at end;
    new.live_emailed_at := case when tg_op = 'INSERT' then null else old.live_emailed_at end;
    if tg_op = 'UPDATE' then
      new.user_id := old.user_id;
      new.created_at := old.created_at;
      new.preview_token := old.preview_token;
      new.custom_domain := old.custom_domain;
      if not (select public.is_admin()) then
        new.site := old.site;
        new.subdomain := old.subdomain;
        new.ai_credits := old.ai_credits;
      end if;
    else
      new.site := null;
      new.subdomain := null;
      new.custom_domain := null;
      new.ai_credits := 0;
    end if;
    if new.status = 'live' and (tg_op = 'INSERT' or old.status is distinct from 'live') then
      raise exception 'Use the Go live button so the customer''s free trial starts.';
    end if;
  end if;
  return new;
end;
$$;

-- 2. Visitors who aren't logged in only ever need to join the mailing list.
--    Take away every other table permission they had (row rules already blocked them;
--    this is a second lock), and limit the sign-up to its four fields.
revoke all on all tables in schema public from anon;
grant insert (name, email, interest, source) on public.waitlist to anon;

-- 3. Logged-in users never need to empty, trigger or reference tables directly.
revoke truncate, trigger, references on all tables in schema public from authenticated;

-- Same rules for tables made in future.
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke truncate, trigger, references on tables from authenticated;

-- 4. Mailing list sign-ups: sensible sizes and a real-looking email, so the list can't be stuffed with junk.
alter table public.waitlist
  add constraint waitlist_email_format check (length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add constraint waitlist_name_len check (name is null or length(name) <= 120),
  add constraint waitlist_interest_len check (interest is null or length(interest) <= 100),
  add constraint waitlist_source_len check (source is null or length(source) <= 100);
