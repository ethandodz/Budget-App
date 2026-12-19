-- Budget App: run this once in Supabase → SQL Editor → New query → Run.
-- (Safe to run again; it won't delete anything.)
--
-- How sharing works: each phone signs in anonymously (no email), then
-- joins a family by typing the family code. Only phones that joined a
-- family can read or change its data. The code itself is never stored,
-- only a fingerprint (hash) of it, and wrong guesses are throttled.
--
-- Also turn on: Authentication → Sign In / Providers → "Allow anonymous sign-ins".

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.families (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.family_members (
  family_id  uuid not null references public.families(id) on delete cascade,
  user_id    uuid not null,
  name       text,
  joined_at  timestamptz not null default now(),
  primary key (family_id, user_id)
);

create table if not exists public.family_records (
  family_id  uuid not null references public.families(id) on delete cascade,
  id         text not null,               -- "<type>__<record id>"
  type       text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (family_id, id)
);

-- wrong-code attempts, used to slow down guessing
create table if not exists public.family_join_failures (
  at timestamptz not null default now()
);

alter table public.families             enable row level security;
alter table public.family_members       enable row level security;
alter table public.family_records       enable row level security;
alter table public.family_join_failures enable row level security; -- no policies: only the functions below touch it

-- "Maple River 42" and "maple-river-42" are the same code.
create or replace function public.normalize_family_code(code text) returns text
  language sql immutable
  as $$ select trim(both '-' from regexp_replace(lower(coalesce(code, '')), '[^a-z0-9]+', '-', 'g')) $$;

create or replace function public.family_code_hash(code text) returns text
  language sql immutable set search_path = public, extensions
  as $$ select encode(extensions.digest('budget-app:' || public.normalize_family_code(code), 'sha256'), 'hex') $$;

create or replace function public.is_family_member(fid uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.family_members m where m.family_id = fid and m.user_id = auth.uid()) $$;

create or replace function public.family_guess_limit_reached() returns boolean
  language sql stable security definer set search_path = public
  as $$ select count(*) >= 30 from public.family_join_failures where at > now() - interval '1 hour' $$;

-- Start a new family with this code. Returns {"family_id": ...} or {"error": ...}.
create or replace function public.start_family(code text, member_name text default null) returns jsonb
  language plpgsql security definer set search_path = public
  as $$
declare
  fid uuid;
begin
  if auth.uid() is null then return jsonb_build_object('error', 'not_signed_in'); end if;
  if length(replace(public.normalize_family_code(code), '-', '')) < 10 then
    return jsonb_build_object('error', 'too_short');
  end if;
  if public.family_guess_limit_reached() then return jsonb_build_object('error', 'throttled'); end if;
  insert into public.families (code_hash) values (public.family_code_hash(code))
    on conflict (code_hash) do nothing
    returning id into fid;
  if fid is null then
    -- counts as a guess, so "start" can't be used to probe codes
    insert into public.family_join_failures default values;
    return jsonb_build_object('error', 'taken');
  end if;
  insert into public.family_members (family_id, user_id, name) values (fid, auth.uid(), member_name);
  return jsonb_build_object('family_id', fid);
end $$;

-- Join the family with this code. Returns {"family_id": ...} or {"error": ...}.
create or replace function public.join_family(code text, member_name text default null) returns jsonb
  language plpgsql security definer set search_path = public
  as $$
declare
  fid uuid;
begin
  if auth.uid() is null then return jsonb_build_object('error', 'not_signed_in'); end if;
  if public.family_guess_limit_reached() then return jsonb_build_object('error', 'throttled'); end if;
  select id into fid from public.families where code_hash = public.family_code_hash(code);
  if fid is null then
    insert into public.family_join_failures default values;
    perform pg_sleep(1);
    return jsonb_build_object('error', 'not_found');
  end if;
  insert into public.family_members (family_id, user_id, name) values (fid, auth.uid(), member_name)
    on conflict (family_id, user_id) do update set name = excluded.name;
  return jsonb_build_object('family_id', fid);
end $$;

create or replace function public.leave_family(fid uuid) returns void
  language sql security definer set search_path = public
  as $$ delete from public.family_members where family_id = fid and user_id = auth.uid() $$;

revoke all on function public.start_family(text, text), public.join_family(text, text), public.leave_family(uuid) from public, anon;
grant execute on function public.start_family(text, text), public.join_family(text, text), public.leave_family(uuid) to authenticated;

drop policy if exists "members see family"        on public.families;
drop policy if exists "members see each other"    on public.family_members;
drop policy if exists "members remove devices"    on public.family_members;
drop policy if exists "members use family records" on public.family_records;

create policy "members see family" on public.families
  for select to authenticated using (public.is_family_member(id));

create policy "members see each other" on public.family_members
  for select to authenticated using (public.is_family_member(family_id));

create policy "members remove devices" on public.family_members
  for delete to authenticated using (public.is_family_member(family_id));

create policy "members use family records" on public.family_records
  for all to authenticated
  using (public.is_family_member(family_id))
  with check (public.is_family_member(family_id));

-- Live updates between phones
do $$ begin alter publication supabase_realtime add table public.family_records;
exception when duplicate_object then null; end $$;

-- Optional cleanup: if you ran the older email-based version of this file,
-- its tables are no longer used. To remove them, run these two lines:
--   drop table if exists public.records;
--   drop table if exists public.households;
