-- Budget App: run this once in Supabase → SQL Editor → New query → Run.
-- It creates the two tables the app uses and locks them down so only the
-- people listed in a household's `members` can see or change its data.

create table if not exists public.households (
  id          text primary key,
  members     text[] not null,
  created_by  text,
  created_at  timestamptz not null default now()
);

create table if not exists public.records (
  household_id text not null references public.households(id) on delete cascade,
  id           text not null,               -- "<type>__<record id>"
  type         text not null,
  data         jsonb not null,
  updated_at   timestamptz not null default now(),
  primary key (household_id, id)
);

alter table public.households enable row level security;
alter table public.records    enable row level security;

-- The signed-in user's email, lower-cased.
create or replace function public.my_email() returns text
  language sql stable
  as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- Is the signed-in user a member of household `hid`?
create or replace function public.is_household_member(hid text) returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.households h where h.id = hid and public.my_email() = any (h.members)) $$;

drop policy if exists "members read household"   on public.households;
drop policy if exists "create own household"     on public.households;
drop policy if exists "members update household" on public.households;
drop policy if exists "members use records"      on public.records;

create policy "members read household" on public.households
  for select to authenticated using (public.my_email() = any (members));

create policy "create own household" on public.households
  for insert to authenticated with check (members = array[public.my_email()] and created_by = public.my_email());

-- Members can add/remove people, but can't remove themselves by accident
-- in a way that locks everyone out (the updated list must still include them).
create policy "members update household" on public.households
  for update to authenticated
  using (public.my_email() = any (members))
  with check (public.my_email() = any (members));

create policy "members use records" on public.records
  for all to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- Live updates between phones
do $$
begin
  alter publication supabase_realtime add table public.records;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.households;
exception when duplicate_object then null;
end $$;
