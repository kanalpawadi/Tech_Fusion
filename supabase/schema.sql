-- Tech Fusion — student accounts, project requests and admin panel.
-- Run this whole file once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- It is safe to run again: it only creates what is missing and replaces the rules.

-- ─────────────────────────────────────────────────────────────
-- 1. Admins: anyone whose (verified) email is in this list can open admin.html.
--    Add more with:  insert into public.admins (email) values ('someone@gmail.com');
-- ─────────────────────────────────────────────────────────────
create table if not exists public.admins (
  email text primary key check (email = lower(email))
);
insert into public.admins (email) values ('techfusionteamwork@gmail.com')
  on conflict do nothing;

alter table public.admins enable row level security;
-- No policies: nobody can read or change this list from the website. Edit it in the SQL Editor only.

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  -- The email must be confirmed, so nobody can sign up with the admin address and skip the check.
  and exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
  );
$$;
grant execute on function public.is_admin() to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 2. Profiles: one row per student, filled from the sign-up form or Google.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text,
  full_name  text check (char_length(full_name) <= 80),
  phone      text check (char_length(phone) <= 20),
  college    text check (char_length(college) <= 120),
  branch     text check (char_length(branch) <= 80),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- Create the profile automatically when someone signs up (email or Google).
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, phone)
  values (
    new.id,
    new.email,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 80),
    left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 20)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─────────────────────────────────────────────────────────────
-- 3. Project requests
--    Status flow: submitted → under_review → quoted → finalized → in_progress → delivered
--    (or cancelled at any point).
-- ─────────────────────────────────────────────────────────────
create table if not exists public.project_requests (
  id            uuid primary key default gen_random_uuid(),
  ref           text unique not null,
  student_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,

  -- Filled by the student
  student_name  text not null check (char_length(student_name) between 1 and 80),
  email         text not null check (char_length(email) <= 120),
  phone         text not null check (char_length(phone) <= 20),
  college       text not null check (char_length(college) between 1 and 120),
  branch        text check (char_length(branch) <= 80),
  project_title text not null check (char_length(project_title) between 3 and 120),
  project_type  text not null check (project_type in ('Mini project', 'Mega project')),
  domain        text check (char_length(domain) <= 60),
  description   text not null check (char_length(description) between 20 and 2000),
  deadline      date,
  budget        text check (char_length(budget) <= 40),

  -- Filled by Tech Fusion (students can read but never change these)
  status            text not null default 'submitted'
                    check (status in ('submitted', 'under_review', 'quoted', 'finalized', 'in_progress', 'delivered', 'cancelled')),
  quoted_price      numeric(10, 2) check (quoted_price >= 0),
  final_price       numeric(10, 2) check (final_price >= 0),
  advance_amount    numeric(10, 2) check (advance_amount >= 0),
  components        text check (char_length(components) <= 2000),
  expected_delivery date,
  admin_message     text check (char_length(admin_message) <= 2000),
  finalized_at      timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists project_requests_student_idx on public.project_requests (student_id, created_at desc);
create index if not exists project_requests_status_idx  on public.project_requests (status, created_at desc);

alter table public.project_requests enable row level security;

drop policy if exists "requests: read own or admin" on public.project_requests;
create policy "requests: read own or admin" on public.project_requests
  for select using (student_id = auth.uid() or public.is_admin());

drop policy if exists "requests: students create own" on public.project_requests;
create policy "requests: students create own" on public.project_requests
  for insert with check (student_id = auth.uid());

drop policy if exists "requests: admin updates" on public.project_requests;
create policy "requests: admin updates" on public.project_requests
  for update using (public.is_admin()) with check (public.is_admin());

-- Students may cancel their own request while it is still waiting for review.
drop policy if exists "requests: students cancel early" on public.project_requests;
create policy "requests: students cancel early" on public.project_requests
  for update using (student_id = auth.uid() and status in ('submitted', 'under_review'))
  with check (student_id = auth.uid() and status = 'cancelled');

-- Guard: a student's insert/update can never set prices, status (other than cancel) or admin fields.
create or replace function public.guard_project_request()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.ref := 'TF-' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD') || '-'
               || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
    new.created_at := now();
    if not public.is_admin() then
      new.student_id := auth.uid();
      new.status := 'submitted';
      new.quoted_price := null; new.final_price := null; new.advance_amount := null;
      new.components := null; new.expected_delivery := null;
      new.admin_message := null; new.finalized_at := null;
    end if;
  else
    if not public.is_admin() then
      -- Only the status may change, and only to cancelled (the policy above checks that too).
      new := old;
      new.status := 'cancelled';
    end if;
    new.id := old.id; new.ref := old.ref; new.student_id := old.student_id; new.created_at := old.created_at;
    if new.status = 'finalized' and old.status is distinct from 'finalized' then
      new.finalized_at := now();
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists project_requests_guard on public.project_requests;
create trigger project_requests_guard
  before insert or update on public.project_requests
  for each row execute function public.guard_project_request();

-- Nobody deletes requests from the website (cancel instead). Admins can delete in the Table Editor.
