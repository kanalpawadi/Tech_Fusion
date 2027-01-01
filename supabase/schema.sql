-- Tech Fusion — student accounts, project requests and admin panel.
-- Run this whole file once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- It is safe to run again: it only creates what is missing and replaces the rules.

-- ─────────────────────────────────────────────────────────────
-- 1. Team roles
--    superadmin (owner): everything — all admin work, add/remove/promote admins.
--    admin:              manage project requests, including deleting them (one admin: techfusionteamwork@gmail.com).
--    Everyone else is a student.
--    Manage the team from admin.html → Team. Rules that always hold:
--      • nobody can remove or demote themselves
--      • the last superadmin can never be removed or demoted
-- ─────────────────────────────────────────────────────────────
create table if not exists public.admins (
  email text primary key check (email = lower(email))
);
alter table public.admins add column if not exists role text not null default 'admin';
alter table public.admins add column if not exists added_by text;
alter table public.admins add column if not exists created_at timestamptz not null default now();
alter table public.admins drop constraint if exists admins_role_check;
alter table public.admins add constraint admins_role_check check (role in ('admin', 'superadmin'));

-- Owner (superadmin) and the business inbox (admin).
insert into public.admins (email, role, added_by) values ('kanalpawadi@gmail.com', 'superadmin', 'setup')
  on conflict (email) do update set role = 'superadmin';
insert into public.admins (email, role, added_by) values ('techfusionteamwork@gmail.com', 'admin', 'setup')
  on conflict (email) do nothing;

alter table public.admins enable row level security;
-- No table policies: the website reads and changes this list only through the functions below.

-- The logged-in user's email, only if it has been confirmed (so nobody can sign up with an
-- admin's address and skip email confirmation). Google sign-ins are always confirmed.
create or replace function public.current_email()
returns text
language sql stable security definer set search_path = public
as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;

-- 'superadmin', 'admin' or 'student'.
create or replace function public.my_role()
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce((select a.role from public.admins a where a.email = public.current_email()), 'student');
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.my_role() in ('admin', 'superadmin'); $$;

create or replace function public.is_superadmin()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.my_role() = 'superadmin'; $$;

grant execute on function public.my_role(), public.is_admin(), public.is_superadmin() to authenticated;
revoke execute on function public.current_email() from public, anon;

-- Team list (admins and superadmins only).
create or replace function public.list_admins()
returns table (email text, role text, added_by text, created_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Only admins can see the team.'; end if;
  return query select a.email, a.role, a.added_by, a.created_at from public.admins a
    order by (a.role = 'superadmin') desc, a.created_at;
end;
$$;

-- Add a team member. Admins may add admins; only a superadmin may add a superadmin.
create or replace function public.add_admin(new_email text, new_role text default 'admin')
returns void
language plpgsql security definer set search_path = public
as $$
declare
  e text := lower(trim(new_email));
begin
  if not public.is_admin() then raise exception 'Only admins can add team members.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That is not a valid email.'; end if;
  if new_role not in ('admin', 'superadmin') then raise exception 'Unknown role.'; end if;
  if new_role = 'superadmin' and not public.is_superadmin() then
    raise exception 'Only a superadmin can add a superadmin.';
  end if;
  if exists (select 1 from public.admins where email = e) then
    raise exception '% is already on the team.', e;
  end if;
  insert into public.admins (email, role, added_by) values (e, new_role, public.current_email());
end;
$$;

-- Change a member's role (superadmin only).
create or replace function public.set_admin_role(target_email text, new_role text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  e text := lower(trim(target_email));
begin
  if not public.is_superadmin() then raise exception 'Only a superadmin can change roles.'; end if;
  if new_role not in ('admin', 'superadmin') then raise exception 'Unknown role.'; end if;
  if e = public.current_email() then raise exception 'You cannot change your own role.'; end if;
  if not exists (select 1 from public.admins where email = e) then raise exception '% is not on the team.', e; end if;
  if new_role = 'admin'
     and (select role from public.admins where email = e) = 'superadmin'
     and (select count(*) from public.admins where role = 'superadmin') <= 1 then
    raise exception 'There must always be at least one superadmin.';
  end if;
  update public.admins set role = new_role where email = e;
end;
$$;

-- Remove a member (superadmin only).
create or replace function public.remove_admin(target_email text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  e text := lower(trim(target_email));
begin
  if not public.is_superadmin() then raise exception 'Only a superadmin can remove team members.'; end if;
  if e = public.current_email() then raise exception 'You cannot remove yourself.'; end if;
  if (select role from public.admins where email = e) = 'superadmin'
     and (select count(*) from public.admins where role = 'superadmin') <= 1 then
    raise exception 'There must always be at least one superadmin.';
  end if;
  delete from public.admins where email = e;
end;
$$;

grant execute on function public.list_admins(), public.add_admin(text, text),
  public.set_admin_role(text, text), public.remove_admin(text) to authenticated;
revoke execute on function public.list_admins(), public.add_admin(text, text),
  public.set_admin_role(text, text), public.remove_admin(text) from anon;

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
--    Status flow:
--      submitted (waiting for approval) → approved → quoted → finalized → in_progress → completed
--      or rejected (by Tech Fusion) / cancelled (by the student while still waiting).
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
  status            text not null default 'submitted',
  quoted_price      numeric(10, 2) check (quoted_price >= 0),
  final_price       numeric(10, 2) check (final_price >= 0),
  components        text check (char_length(components) <= 2000),
  expected_delivery date,
  admin_message     text check (char_length(admin_message) <= 2000),

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Columns added after the first version (safe to re-run).
alter table public.project_requests add column if not exists approved_at  timestamptz;
alter table public.project_requests add column if not exists finalized_at timestamptz;
alter table public.project_requests add column if not exists completed_at timestamptz;

-- Status names used by the first version → current names.
alter table public.project_requests drop constraint if exists project_requests_status_check;
update public.project_requests set status = 'approved'  where status = 'under_review';
update public.project_requests set status = 'completed' where status = 'delivered';
alter table public.project_requests add constraint project_requests_status_check
  check (status in ('submitted', 'approved', 'quoted', 'finalized', 'in_progress', 'completed', 'rejected', 'cancelled'));

create index if not exists project_requests_student_idx on public.project_requests (student_id, created_at desc);
create index if not exists project_requests_status_idx  on public.project_requests (status, created_at desc);

alter table public.project_requests enable row level security;

-- True for the request's own student and for admins.
create or replace function public.can_access_request(rid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from public.project_requests r where r.id = rid and r.student_id = auth.uid()
  );
$$;
grant execute on function public.can_access_request(uuid) to authenticated;

drop policy if exists "requests: read own or admin" on public.project_requests;
create policy "requests: read own or admin" on public.project_requests
  for select using (student_id = auth.uid() or public.is_admin());

drop policy if exists "requests: students create own" on public.project_requests;
create policy "requests: students create own" on public.project_requests
  for insert with check (student_id = auth.uid());

drop policy if exists "requests: admin updates" on public.project_requests;
create policy "requests: admin updates" on public.project_requests
  for update using (public.is_admin()) with check (public.is_admin());

-- Students may cancel their own request while it is still waiting for approval.
drop policy if exists "requests: students cancel early" on public.project_requests;
create policy "requests: students cancel early" on public.project_requests
  for update using (student_id = auth.uid() and status = 'submitted')
  with check (student_id = auth.uid() and status = 'cancelled');

-- The admin and the superadmin may delete a request (students cancel instead).
drop policy if exists "requests: superadmin deletes" on public.project_requests;
drop policy if exists "requests: admins delete" on public.project_requests;
create policy "requests: admins delete" on public.project_requests
  for delete using (public.is_admin());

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
      new.quoted_price := null; new.final_price := null;
      new.components := null; new.expected_delivery := null; new.admin_message := null;
      new.approved_at := null; new.finalized_at := null; new.completed_at := null;
    end if;
  else
    if not public.is_admin() then
      -- A student may only cancel (the policy above checks that too). Anything else is refused,
      -- never silently turned into a cancellation.
      if new.status is distinct from 'cancelled' then
        raise exception 'Only Tech Fusion can change this project.';
      end if;
      new := old;
      new.status := 'cancelled';
    end if;
    new.id := old.id; new.ref := old.ref; new.student_id := old.student_id; new.created_at := old.created_at;
    if new.status is distinct from old.status then
      if new.status in ('approved', 'quoted', 'finalized', 'in_progress', 'completed') and new.approved_at is null then
        new.approved_at := now();
      end if;
      if new.status in ('finalized', 'in_progress', 'completed') and new.finalized_at is null then
        new.finalized_at := now();
      end if;
      if new.status = 'completed' then new.completed_at := now(); end if;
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

-- ─────────────────────────────────────────────────────────────
-- 4. Activity history (written automatically; admins read it in the admin panel)
-- ─────────────────────────────────────────────────────────────
create table if not exists public.request_events (
  id         bigint generated always as identity primary key,
  request_id uuid not null references public.project_requests (id) on delete cascade,
  actor      text,
  action     text not null,
  created_at timestamptz not null default now()
);
create index if not exists request_events_request_idx on public.request_events (request_id, created_at);

alter table public.request_events enable row level security;
drop policy if exists "events: admins read" on public.request_events;
create policy "events: admins read" on public.request_events
  for select using (public.is_admin());
-- No insert/update/delete policies: only the triggers below write here.

create or replace function public.log_event(rid uuid, what text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.request_events (request_id, actor, action)
  values (rid, coalesce(public.current_email(), 'system'), what);
$$;
revoke execute on function public.log_event(uuid, text) from public, anon, authenticated;

create or replace function public.money_text(v numeric)
returns text
language sql immutable
as $$ select '₹' || trim(trailing '.' from trim(trailing '0' from to_char(v, 'FM99,99,99,990.00'))); $$;

create or replace function public.log_request_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_event(new.id, 'Registered the project');
    return new;
  end if;
  if new.status is distinct from old.status then
    perform public.log_event(new.id, 'Status: ' || old.status || ' → ' || new.status);
  end if;
  if new.quoted_price is distinct from old.quoted_price then
    perform public.log_event(new.id, 'Quotation set to ' || coalesce(public.money_text(new.quoted_price), 'none'));
  end if;
  if new.final_price is distinct from old.final_price then
    perform public.log_event(new.id, 'Final price set to ' || coalesce(public.money_text(new.final_price), 'none'));
  end if;
  if new.expected_delivery is distinct from old.expected_delivery then
    perform public.log_event(new.id, 'Expected delivery set to ' || coalesce(to_char(new.expected_delivery, 'DD Mon YYYY'), 'none'));
  end if;
  return new;
end;
$$;

drop trigger if exists project_requests_log on public.project_requests;
create trigger project_requests_log
  after insert or update on public.project_requests
  for each row execute function public.log_request_change();

-- ─────────────────────────────────────────────────────────────
-- 5. Payments — recorded by admins only; the student sees them (paid / balance)
-- ─────────────────────────────────────────────────────────────
create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.project_requests (id) on delete cascade,
  amount      numeric(10, 2) not null check (amount > 0),
  paid_on     date not null default (now() at time zone 'Asia/Kolkata')::date,
  method      text not null check (method in ('UPI', 'Cash', 'Bank transfer', 'Card', 'Other')),
  reference   text check (char_length(reference) <= 80),
  note        text check (char_length(note) <= 200),
  recorded_by text,
  created_at  timestamptz not null default now()
);
create index if not exists payments_request_idx on public.payments (request_id, paid_on);

alter table public.payments enable row level security;
drop policy if exists "payments: read own or admin" on public.payments;
create policy "payments: read own or admin" on public.payments
  for select using (public.can_access_request(request_id));
drop policy if exists "payments: admins add" on public.payments;
create policy "payments: admins add" on public.payments
  for insert with check (public.is_admin());
drop policy if exists "payments: admins remove" on public.payments;
create policy "payments: admins remove" on public.payments
  for delete using (public.is_admin());
-- No update policy: a wrong entry is removed and added again, so the history shows both.

create or replace function public.log_payment()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.recorded_by := public.actor_label();
    new.created_at := now();
    return new;
  end if;
  return old;
end;
$$;
drop trigger if exists payments_stamp on public.payments;
create trigger payments_stamp before insert on public.payments
  for each row execute function public.log_payment();

create or replace function public.log_payment_event()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_event(new.request_id, 'Payment recorded: ' || public.money_text(new.amount) || ' by ' || new.method
      || coalesce(' (' || new.reference || ')', '') || ' on ' || to_char(new.paid_on, 'DD Mon YYYY'));
    return new;
  end if;
  perform public.log_event(old.request_id, 'Payment removed: ' || public.money_text(old.amount) || ' by ' || old.method
    || ' on ' || to_char(old.paid_on, 'DD Mon YYYY'));
  return old;
end;
$$;
drop trigger if exists payments_log on public.payments;
create trigger payments_log after insert or delete on public.payments
  for each row execute function public.log_payment_event();

-- ─────────────────────────────────────────────────────────────
-- 6. Project photos and video links (added by the student or an admin)
--    Photos live in the private storage bucket "project-media", in a folder named after the request id.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.project_media (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.project_requests (id) on delete cascade,
  kind       text not null check (kind in ('photo', 'video')),
  url        text check (char_length(url) <= 500),
  path       text check (char_length(path) <= 300),
  caption    text check (char_length(caption) <= 120),
  added_by   uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((kind = 'video' and url ~ '^https://' and path is null) or (kind = 'photo' and path is not null and url is null))
);
create index if not exists project_media_request_idx on public.project_media (request_id, created_at);

alter table public.project_media enable row level security;
drop policy if exists "media: read own or admin" on public.project_media;
create policy "media: read own or admin" on public.project_media
  for select using (public.can_access_request(request_id));
drop policy if exists "media: add own or admin" on public.project_media;
create policy "media: add own or admin" on public.project_media
  for insert with check (
    public.can_access_request(request_id)
    and (kind = 'video' or path like request_id::text || '/%')
  );
drop policy if exists "media: remove own or admin" on public.project_media;
create policy "media: remove own or admin" on public.project_media
  for delete using (public.is_admin() or (added_by = auth.uid() and public.can_access_request(request_id)));

-- At most 10 photos and 10 video links per project; nothing new on rejected or cancelled projects.
create or replace function public.guard_project_media()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.added_by := auth.uid();
  new.created_at := now();
  if (select status from public.project_requests where id = new.request_id) in ('rejected', 'cancelled') then
    raise exception 'This project is closed.';
  end if;
  if (select count(*) from public.project_media m where m.request_id = new.request_id and m.kind = new.kind) >= 10 then
    raise exception 'You can add up to 10 % per project.', case when new.kind = 'photo' then 'photos' else 'video links' end;
  end if;
  return new;
end;
$$;
drop trigger if exists project_media_guard on public.project_media;
create trigger project_media_guard before insert on public.project_media
  for each row execute function public.guard_project_media();

create or replace function public.log_media_event()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.log_event(new.request_id, case when new.kind = 'photo' then 'Added a photo' else 'Added a video link' end);
  return new;
end;
$$;
drop trigger if exists project_media_log on public.project_media;
create trigger project_media_log after insert on public.project_media
  for each row execute function public.log_media_event();

-- Storage bucket for photos: private, 5 MB per file, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-media', 'project-media', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Folder name = request id. Read/upload: that request's student or an admin. Delete: the same.
create or replace function public.can_access_media_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  rid uuid;
begin
  begin
    rid := split_part(object_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.can_access_request(rid);
end;
$$;
grant execute on function public.can_access_media_path(text) to authenticated;

drop policy if exists "project-media: read" on storage.objects;
create policy "project-media: read" on storage.objects
  for select to authenticated using (bucket_id = 'project-media' and public.can_access_media_path(name));
drop policy if exists "project-media: upload" on storage.objects;
create policy "project-media: upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'project-media' and public.can_access_media_path(name));
drop policy if exists "project-media: delete" on storage.objects;
create policy "project-media: delete" on storage.objects
  for delete to authenticated using (bucket_id = 'project-media' and public.can_access_media_path(name));

-- ─────────────────────────────────────────────────────────────
-- 7. Reviews — one per project, by its student, after the project is completed
-- ─────────────────────────────────────────────────────────────
create table if not exists public.reviews (
  request_id   uuid primary key references public.project_requests (id) on delete cascade,
  student_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rating       int not null check (rating between 1 and 5),
  feedback     text check (char_length(feedback) <= 1000),
  show_on_site boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.reviews enable row level security;
drop policy if exists "reviews: read own or admin" on public.reviews;
create policy "reviews: read own or admin" on public.reviews
  for select using (public.can_access_request(request_id));
drop policy if exists "reviews: student adds after completion" on public.reviews;
create policy "reviews: student adds after completion" on public.reviews
  for insert with check (
    student_id = auth.uid()
    and exists (select 1 from public.project_requests r
                where r.id = request_id and r.student_id = auth.uid() and r.status = 'completed')
  );
drop policy if exists "reviews: student edits own" on public.reviews;
create policy "reviews: student edits own" on public.reviews
  for update using (student_id = auth.uid()) with check (student_id = auth.uid());
drop policy if exists "reviews: superadmin removes" on public.reviews;
create policy "reviews: superadmin removes" on public.reviews
  for delete using (public.is_superadmin());

create or replace function public.stamp_review()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.student_id := auth.uid();
    new.created_at := now();
    perform public.log_event(new.request_id, 'Student review: ' || new.rating || '★');
  else
    new.request_id := old.request_id; new.student_id := old.student_id; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists reviews_stamp on public.reviews;
create trigger reviews_stamp before insert or update on public.reviews
  for each row execute function public.stamp_review();

-- ─────────────────────────────────────────────────────────────
-- 8. Chat — messages between the student and Tech Fusion, one conversation per project
--    from_admin = true when sent from the admin panel. read_at is set when the other side opens the chat.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.project_requests (id) on delete cascade,
  sender_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  sender_name text,
  from_admin  boolean not null default false,
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists chat_messages_request_idx on public.chat_messages (request_id, created_at);

alter table public.chat_messages enable row level security;
drop policy if exists "chat: read own or admin" on public.chat_messages;
create policy "chat: read own or admin" on public.chat_messages
  for select using (public.can_access_request(request_id));
drop policy if exists "chat: student or admin writes" on public.chat_messages;
create policy "chat: student or admin writes" on public.chat_messages
  for insert with check (
    sender_id = auth.uid() and (
      (from_admin and public.is_admin())
      or (not from_admin and exists (select 1 from public.project_requests r
                                      where r.id = request_id and r.student_id = auth.uid()))
    )
  );
drop policy if exists "chat: superadmin removes" on public.chat_messages;
create policy "chat: superadmin removes" on public.chat_messages
  for delete using (public.is_superadmin());
-- No update policy: messages cannot be edited. read_at is set only through mark_chat_read().

create or replace function public.stamp_chat_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.sender_id := auth.uid();
  new.created_at := now();
  new.read_at := null;
  new.body := btrim(new.body);
  if new.from_admin then
    new.sender_name := 'Tech Fusion';
  else
    select coalesce(nullif(p.full_name, ''), r.student_name) into new.sender_name
      from public.project_requests r left join public.profiles p on p.id = r.student_id
      where r.id = new.request_id;
  end if;
  return new;
end;
$$;
drop trigger if exists chat_messages_stamp on public.chat_messages;
create trigger chat_messages_stamp before insert on public.chat_messages
  for each row execute function public.stamp_chat_message();

-- Marks the other side's messages in a project's chat as read (the student reads admin messages and vice versa).
create or replace function public.mark_chat_read(rid uuid, as_admin boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if as_admin and not public.is_admin() then return; end if;
  if not as_admin and not exists (select 1 from public.project_requests r where r.id = rid and r.student_id = auth.uid()) then return; end if;
  update public.chat_messages set read_at = now()
    where request_id = rid and read_at is null and from_admin = (not as_admin);
end;
$$;
grant execute on function public.mark_chat_read(uuid, boolean) to authenticated;

-- Live updates: new messages appear without refreshing the page.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages') then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
exception when undefined_object then
  null; -- no realtime publication on this database: chat still works, it just refreshes on its own every few seconds
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- 9. Reviews on the home page — only those the student allowed (show_on_site), without emails or phones.
-- ─────────────────────────────────────────────────────────────
create or replace function public.public_reviews(max_rows int default 12)
returns table (first_name text, college text, project_type text, rating int, feedback text, created_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select split_part(btrim(r.student_name), ' ', 1), r.college, r.project_type, v.rating, v.feedback, v.created_at
  from public.reviews v join public.project_requests r on r.id = v.request_id
  where v.show_on_site and v.rating >= 4 and r.status = 'completed'
  order by v.created_at desc
  limit least(greatest(coalesce(max_rows, 12), 1), 24);
$$;
grant execute on function public.public_reviews(int) to anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- 10. Project files from Tech Fusion (report, PPT, code ZIP…)
--     Admins upload. The student sees the list at once and can download once the project is paid in full.
--     Files live in the private storage bucket "project-files", in a folder named after the request id.
-- ─────────────────────────────────────────────────────────────
create table if not exists public.project_files (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.project_requests (id) on delete cascade,
  path        text not null unique check (char_length(path) <= 300),
  name        text not null check (char_length(name) between 1 and 200),
  size_bytes  bigint,
  uploaded_by text,
  created_at  timestamptz not null default now()
);
create index if not exists project_files_request_idx on public.project_files (request_id, created_at);

-- True for admins, and for the project's student once the price is set and fully paid.
create or replace function public.can_download_files(rid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from public.project_requests r
    where r.id = rid and r.student_id = auth.uid()
      and coalesce(r.final_price, r.quoted_price) is not null
      and (select coalesce(sum(p.amount), 0) from public.payments p where p.request_id = r.id)
          >= coalesce(r.final_price, r.quoted_price)
  );
$$;
grant execute on function public.can_download_files(uuid) to authenticated;

alter table public.project_files enable row level security;
drop policy if exists "files: list own or admin" on public.project_files;
create policy "files: list own or admin" on public.project_files
  for select using (public.can_access_request(request_id));
drop policy if exists "files: admins add" on public.project_files;
create policy "files: admins add" on public.project_files
  for insert with check (public.is_admin() and path like request_id::text || '/%');
drop policy if exists "files: admins remove" on public.project_files;
create policy "files: admins remove" on public.project_files
  for delete using (public.is_admin());

create or replace function public.stamp_project_file()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.uploaded_by := public.actor_label();
  new.created_at := now();
  perform public.log_event(new.request_id, 'File shared: ' || new.name);
  return new;
end;
$$;
drop trigger if exists project_files_stamp on public.project_files;
create trigger project_files_stamp before insert on public.project_files
  for each row execute function public.stamp_project_file();

-- Private bucket, up to 50 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('project-files', 'project-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

create or replace function public.can_download_file_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  rid uuid;
begin
  begin
    rid := split_part(object_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.can_download_files(rid);
end;
$$;
grant execute on function public.can_download_file_path(text) to authenticated;

drop policy if exists "project-files: download" on storage.objects;
create policy "project-files: download" on storage.objects
  for select to authenticated using (bucket_id = 'project-files' and public.can_download_file_path(name));
drop policy if exists "project-files: admins upload" on storage.objects;
create policy "project-files: admins upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'project-files' and public.is_admin());
drop policy if exists "project-files: admins delete" on storage.objects;
create policy "project-files: admins delete" on storage.objects
  for delete to authenticated using (bucket_id = 'project-files' and public.is_admin());

-- ─────────────────────────────────────────────────────────────
-- 11. One admin (techfusionteamwork@gmail.com) + the superadmin. The admin never sees superadmin details:
--     • only the superadmin can list or add team members
--     • the superadmin's actions are recorded as "Superadmin", never with their email
-- ─────────────────────────────────────────────────────────────
create or replace function public.actor_label()
returns text
language sql stable security definer set search_path = public
as $$ select case when public.is_superadmin() then 'Superadmin' else public.current_email() end; $$;
revoke execute on function public.actor_label() from public, anon;

create or replace function public.log_event(rid uuid, what text)
returns void
language sql security definer set search_path = public
as $$
  -- Skips projects that are being deleted (their payments and files go with them).
  insert into public.request_events (request_id, actor, action)
  select rid, coalesce(public.actor_label(), 'system'), what
  where exists (select 1 from public.project_requests where id = rid);
$$;
revoke execute on function public.log_event(uuid, text) from public, anon, authenticated;

create or replace function public.list_admins()
returns table (email text, role text, added_by text, created_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_superadmin() then raise exception 'Only the superadmin can see the team.'; end if;
  return query select a.email, a.role, a.added_by, a.created_at from public.admins a
    order by (a.role = 'superadmin') desc, a.created_at;
end;
$$;

create or replace function public.add_admin(new_email text, new_role text default 'admin')
returns void
language plpgsql security definer set search_path = public
as $$
declare
  e text := lower(trim(new_email));
begin
  if not public.is_superadmin() then raise exception 'Only the superadmin can add team members.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That is not a valid email.'; end if;
  if new_role not in ('admin', 'superadmin') then raise exception 'Unknown role.'; end if;
  if exists (select 1 from public.admins where email = e) then
    raise exception '% is already on the team.', e;
  end if;
  insert into public.admins (email, role, added_by) values (e, new_role, 'Superadmin');
end;
$$;

-- Hide the superadmin's email on records written before this change.
update public.request_events set actor = 'Superadmin'
  where actor in (select email from public.admins where role = 'superadmin');
update public.payments set recorded_by = 'Superadmin'
  where recorded_by in (select email from public.admins where role = 'superadmin');
update public.project_files set uploaded_by = 'Superadmin'
  where uploaded_by in (select email from public.admins where role = 'superadmin');
update public.admins set added_by = 'Superadmin'
  where added_by in (select email from public.admins where role = 'superadmin');

-- ─────────────────────────────────────────────────────────────
-- 12. Team members, added by the student when registering: up to 4, each {"name": "...", "phone": "..."}.
-- ─────────────────────────────────────────────────────────────
alter table public.project_requests add column if not exists team_members jsonb not null default '[]'::jsonb;
alter table public.project_requests drop constraint if exists project_requests_team_members_check;
alter table public.project_requests add constraint project_requests_team_members_check check (
  jsonb_typeof(team_members) = 'array' and jsonb_array_length(team_members) <= 4 and char_length(team_members::text) <= 1000
);

-- ─────────────────────────────────────────────────────────────
-- 13. The admin can delete projects too (was superadmin only)
drop policy if exists "requests: superadmin deletes" on public.project_requests;
drop policy if exists "requests: admins delete" on public.project_requests;
create policy "requests: admins delete" on public.project_requests
  for delete using (public.is_admin());

-- ─────────────────────────────────────────────────────────────
-- 14. Money tracker: other income and expenses (admin + superadmin only).
--     Project payments stay in public.payments and count as money in automatically.
create table if not exists public.money_entries (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('in', 'out')),
  entry_date  date not null default (now() at time zone 'Asia/Kolkata')::date,
  amount      numeric(10, 2) not null check (amount > 0 and amount <= 10000000),
  category    text not null check (char_length(category) between 1 and 40),
  method      text not null default 'Cash' check (method in ('UPI', 'Cash', 'Bank transfer', 'Card', 'Other')),
  note        text check (char_length(note) <= 200),
  request_id  uuid references public.project_requests (id) on delete set null,
  recorded_by text,
  created_at  timestamptz not null default now()
);
create index if not exists money_entries_date_idx on public.money_entries (entry_date desc);
alter table public.money_entries enable row level security;

drop policy if exists "money: admins read" on public.money_entries;
create policy "money: admins read" on public.money_entries for select using (public.is_admin());
drop policy if exists "money: admins add" on public.money_entries;
create policy "money: admins add" on public.money_entries for insert with check (public.is_admin());
drop policy if exists "money: admins delete" on public.money_entries;
create policy "money: admins delete" on public.money_entries for delete using (public.is_admin());
grant select, insert, delete on public.money_entries to authenticated;

-- Who added it and when are set by the database, not the browser.
create or replace function public.stamp_money_entry()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  new.recorded_by := coalesce(public.actor_label(), 'admin');
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists money_entries_stamp on public.money_entries;
create trigger money_entries_stamp before insert on public.money_entries
  for each row execute function public.stamp_money_entry();

-- ─────────────────────────────────────────────────────────────
-- 15. Security hardening: logged-out visitors may call only public_reviews().
--     Postgres lets anyone call a new function by default. Every function here already checks
--     who is calling, but taking the right away from "anon" means a visitor can't even try.
--     Logged-in users keep the access Supabase gives them; the functions decide the rest.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end;
$$;
grant execute on function public.public_reviews(int) to anon, authenticated;
grant execute on function public.my_role(), public.is_admin(), public.is_superadmin(),
  public.can_access_request(uuid), public.can_access_media_path(text), public.mark_chat_read(uuid, boolean),
  public.can_download_files(uuid), public.can_download_file_path(text),
  public.list_admins(), public.add_admin(text, text), public.set_admin_role(text, text), public.remove_admin(text)
  to authenticated;
-- Functions added later are not callable by logged-out visitors either.
alter default privileges in schema public revoke execute on functions from public, anon;

-- ─────────────────────────────────────────────────────────────
-- 16. Group projects: the student says how many are in the group (2–5, including themselves),
--     must give every other member's name and WhatsApp number, and must accept the refund note.
--     Older projects (registered before this rule) are not touched.
alter table public.project_requests add column if not exists group_size int;
alter table public.project_requests drop constraint if exists project_requests_group_size_check;
alter table public.project_requests add constraint project_requests_group_size_check
  check (group_size is null or group_size between 2 and 5);
alter table public.project_requests add column if not exists refund_ack_at timestamptz;

create or replace function public.check_new_request()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  phones text[];
begin
  if public.is_admin() then return new; end if;
  if new.group_size is null then
    raise exception 'Please choose how many members are in your group.';
  end if;
  if jsonb_array_length(new.team_members) <> new.group_size - 1 then
    raise exception 'Please add the name and WhatsApp number of all % other members of your group.', new.group_size - 1;
  end if;
  select array_agg(regexp_replace(m->>'phone', '\D', '', 'g')) into phones
    from jsonb_array_elements(new.team_members) m;
  if exists (select 1 from jsonb_array_elements(new.team_members) m
             where char_length(btrim(coalesce(m->>'name', ''))) < 2
                or char_length(regexp_replace(coalesce(m->>'phone', ''), '\D', '', 'g')) < 10) then
    raise exception 'Every group member needs a name and a 10-digit WhatsApp number.';
  end if;
  if (select count(distinct right(p, 10)) from unnest(phones) p) <> array_length(phones, 1) then
    raise exception 'Each group member needs a different WhatsApp number.';
  end if;
  if right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 10) = any (select right(p, 10) from unnest(phones) p) then
    raise exception 'A group member can''t use your own WhatsApp number.';
  end if;
  if new.refund_ack_at is null then
    raise exception 'Please accept the payment note (non-refundable once work has started).';
  end if;
  new.refund_ack_at := now();  -- the time is the server's, not the browser's
  return new;
end;
$$;
revoke execute on function public.check_new_request() from public, anon;
drop trigger if exists project_requests_rules on public.project_requests;
create trigger project_requests_rules before insert on public.project_requests
  for each row execute function public.check_new_request();

-- ─────────────────────────────────────────────────────────────
-- 17. PPT / PDF files from the student (synopsis, reference paper, slides), added while registering
--     or later in My Projects. They are kept with the photos: same table, same private bucket, same rules
--     (only that project's student and the admins can open them). Up to 5 files per project, 20 MB each.
alter table public.project_media add column if not exists name text;
alter table public.project_media add column if not exists size_bytes bigint;

-- Replace the old checks, which allowed only photos and videos.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.project_media'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%kind%'
  loop
    execute format('alter table public.project_media drop constraint %I', c.conname);
  end loop;
end;
$$;
alter table public.project_media add constraint project_media_kind_rules check (
  (kind = 'video' and url is not null and url ~ '^https://' and path is null)
  or (kind = 'photo' and path is not null and url is null)
  or (kind = 'document' and path is not null and url is null
      and path ~ '\.(pdf|ppt|pptx)$'
      and name is not null and char_length(name) between 1 and 200
      and size_bytes is not null and size_bytes between 1 and 20971520)
);

create or replace function public.guard_project_media()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  max_items int := case new.kind when 'document' then 5 else 10 end;
begin
  new.added_by := auth.uid();
  new.created_at := now();
  if (select status from public.project_requests where id = new.request_id) in ('rejected', 'cancelled') then
    raise exception 'This project is closed.';
  end if;
  if (select count(*) from public.project_media m where m.request_id = new.request_id and m.kind = new.kind) >= max_items then
    raise exception 'You can add up to % % per project.', max_items,
      case new.kind when 'photo' then 'photos' when 'document' then 'PPT / PDF files' else 'video links' end;
  end if;
  return new;
end;
$$;

create or replace function public.log_media_event()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.log_event(new.request_id, case new.kind
    when 'photo' then 'Added a photo'
    when 'document' then 'Added a file: ' || new.name
    else 'Added a video link' end);
  return new;
end;
$$;
revoke execute on function public.guard_project_media(), public.log_media_event() from public, anon;

update storage.buckets set public = false, file_size_limit = 20971520,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation']
where id = 'project-media';

-- ─────────────────────────────────────────────────────────────
-- 18. Phone / computer notifications (Web Push). Sent by the Supabase function "push" (supabase/functions/push).
--     • push_config: our key pair. Only the function can read it.
--     • push_subscriptions: one row per device that turned notifications on. Students and admins can't read it;
--       they add or remove only their own device through the two functions below.
--     • push_broadcasts: what was sent to everyone. Admins can read it; only the function writes it.
create table if not exists public.push_config (
  id          int primary key default 1 check (id = 1),
  public_key  text not null,
  private_jwk jsonb not null,
  created_at  timestamptz not null default now()
);
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  endpoint   text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh     text not null check (char_length(p256dh) between 80 and 100),
  auth       text not null check (char_length(auth) between 20 and 40),
  device     text check (char_length(device) <= 40),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id, created_at);
create table if not exists public.push_broadcasts (
  id        uuid primary key default gen_random_uuid(),
  title     text not null check (char_length(title) between 3 and 60),
  body      text not null check (char_length(body) between 3 and 180),
  url       text not null default '/',
  sent_by   text,
  sent_at   timestamptz not null default now(),
  devices   int not null default 0,
  delivered int,
  people    int
);
alter table public.push_config enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_broadcasts enable row level security;
revoke all on public.push_config, public.push_subscriptions, public.push_broadcasts from anon, authenticated;
grant all on public.push_config, public.push_subscriptions, public.push_broadcasts to service_role;
grant select on public.push_broadcasts to authenticated;
drop policy if exists "broadcasts: admins read" on public.push_broadcasts;
create policy "broadcasts: admins read" on public.push_broadcasts for select to authenticated using (public.is_admin());

-- Saves this device for the logged-in user. If someone else used the same device before, it moves to the new user.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device text default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Please log in first.'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_device, 40))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, created_at = now();
  -- At most 10 devices each: the oldest ones go.
  delete from public.push_subscriptions where id in (
    select s.id from public.push_subscriptions s where s.user_id = auth.uid() order by s.created_at desc offset 10);
end;
$$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = public
as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- How many people and devices a message to everyone would reach (admins only).
create or replace function public.push_audience()
returns table (people bigint, devices bigint)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query select count(distinct s.user_id), count(*) from public.push_subscriptions s;
end;
$$;
revoke execute on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text), public.push_audience() from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text), public.push_audience() to authenticated;
