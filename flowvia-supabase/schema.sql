-- =====================================================================
-- FLOWVIA — University Digital Letter Management System
-- Supabase schema: tables, roles, row-level security, workflow functions
--
-- Run this whole file once in the Supabase SQL Editor on a fresh project.
-- If you already ran an older version, run reset.sql first.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
create type public.app_role as enum (
  'super_admin',   -- system owner: creates campuses, offices and head accounts
  'campus_admin',  -- campus administrator: final approver of announcements
  'dean',          -- head of a college
  'office_head',   -- head of an office
  'secretary',     -- staff assigned by a dean / office head
  'bookkeeper'     -- staff assigned by a dean / office head
);

create type public.letter_status as enum (
  'draft', 'pending_approval', 'rejected', 'sent', 'archived'
);

create type public.approval_status as enum ('pending', 'approved', 'rejected');

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.campuses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text unique not null,
  created_at timestamptz not null default now()
);

create table public.offices (
  id uuid primary key default gen_random_uuid(),
  campus_id uuid not null references public.campuses(id) on delete cascade,
  name text not null,
  code text not null,
  email text,
  created_at timestamptz not null default now(),
  unique (campus_id, code)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null,
  role public.app_role not null,
  campus_id uuid references public.campuses(id) on delete set null,
  office_id uuid references public.offices(id) on delete set null,
  must_change_password boolean not null default true,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.letters (
  id uuid primary key default gen_random_uuid(),
  sender_office_id uuid not null references public.offices(id),
  created_by uuid not null references public.profiles(id),
  subject text not null default '(No subject)',
  reference_number text,
  body_html text not null default '',
  to_office_ids uuid[] not null default '{}',   -- chosen recipients while drafting
  is_important boolean not null default false,
  status public.letter_status not null default 'draft',
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  rejection_reason text,
  sent_by uuid references public.profiles(id),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- one row per receiving office, created when the letter is sent
create table public.letter_recipients (
  letter_id uuid not null references public.letters(id) on delete cascade,
  recipient_office_id uuid not null references public.offices(id),
  first_opened_at timestamptz,          -- lets the sender see "Seen"
  primary key (letter_id, recipient_office_id)
);

-- Gmail-style personal state: read / unread / starred, per user
create table public.letter_user_state (
  letter_id uuid not null references public.letters(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  is_read boolean not null default false,
  is_starred boolean not null default false,
  read_at timestamptz,
  primary key (letter_id, user_id)
);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  campus_id uuid references public.campuses(id) on delete cascade,
  office_id uuid references public.offices(id) on delete set null,
  created_by uuid not null references public.profiles(id),
  letter_id uuid references public.letters(id) on delete set null,  -- optional: announce a letter
  title text not null,
  body text not null,
  status public.approval_status not null default 'pending',
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  rejection_reason text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index letters_sender_office_idx on public.letters(sender_office_id, status);
create index letter_recipients_office_idx on public.letter_recipients(recipient_office_id);
create index letter_user_state_user_idx on public.letter_user_state(user_id);
create index announcements_campus_status_idx on public.announcements(campus_id, status);
create index profiles_office_idx on public.profiles(office_id);

-- ---------------------------------------------------------------------
-- Helper functions (security definer so RLS policies never recurse)
-- ---------------------------------------------------------------------
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() and is_active $$;

create or replace function public.my_office() returns uuid
language sql stable security definer set search_path = public as
$$ select office_id from public.profiles where id = auth.uid() and is_active $$;

create or replace function public.my_campus() returns uuid
language sql stable security definer set search_path = public as
$$ select campus_id from public.profiles where id = auth.uid() and is_active $$;

create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.my_role() = 'super_admin', false) $$;

-- heads = people allowed to approve/send for their office
create or replace function public.is_head() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.my_role() in ('campus_admin','dean','office_head'), false) $$;

create or replace function public.office_received_letter(p_letter uuid, p_office uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.letter_recipients
                  where letter_id = p_letter and recipient_office_id = p_office) $$;

create or replace function public.letter_sender_office(p_letter uuid) returns uuid
language sql stable security definer set search_path = public as
$$ select sender_office_id from public.letters where id = p_letter $$;

create or replace function public.log_action(p_type text, p_id uuid, p_action text, p_meta jsonb default '{}')
returns void language sql security definer set search_path = public as
$$ insert into public.audit_logs(actor_id, entity_type, entity_id, action, metadata)
   values (auth.uid(), p_type, p_id, p_action, coalesce(p_meta, '{}'::jsonb)) $$;

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

create trigger letters_touch before update on public.letters
for each row execute function public.touch_updated_at();

-- Announcements: campus admin / super admin posts publish immediately,
-- everyone else (deans, office heads) waits for the campus administrator.
create or replace function public.announcement_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_by := auth.uid();
  new.campus_id := coalesce(new.campus_id, public.my_campus());
  new.office_id := coalesce(new.office_id, public.my_office());
  if public.my_role() in ('campus_admin', 'super_admin') then
    new.status := 'approved';
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
    new.published_at := now();
  else
    new.status := 'pending';
    new.published_at := null;
  end if;
  return new;
end $$;

create trigger announcements_defaults before insert on public.announcements
for each row execute function public.announcement_defaults();

-- ---------------------------------------------------------------------
-- Workflow functions (called from the apps with supabase.rpc)
-- ---------------------------------------------------------------------

-- internal: deliver a letter to its recipient offices
create or replace function public._deliver_letter(p_letter uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.letters;
begin
  select * into l from public.letters where id = p_letter;
  if coalesce(array_length(l.to_office_ids, 1), 0) = 0 then
    raise exception 'Choose at least one recipient office.';
  end if;
  insert into public.letter_recipients(letter_id, recipient_office_id)
  select p_letter, o from unnest(l.to_office_ids) o
  where o <> l.sender_office_id
  on conflict do nothing;
  update public.letters
     set status = 'sent', sent_at = now(), sent_by = auth.uid()
   where id = p_letter;
end $$;

-- staff (secretary / bookkeeper) submit a draft to their head
create or replace function public.submit_letter(p_letter uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.letters;
begin
  select * into l from public.letters where id = p_letter for update;
  if l.id is null or l.sender_office_id <> public.my_office() then
    raise exception 'Letter not found.';
  end if;
  if l.status not in ('draft', 'rejected') then
    raise exception 'Only drafts can be submitted.';
  end if;
  if coalesce(array_length(l.to_office_ids, 1), 0) = 0 then
    raise exception 'Choose at least one recipient office.';
  end if;
  update public.letters set status = 'pending_approval', rejection_reason = null where id = p_letter;
  perform public.log_action('letter', p_letter, 'submitted');
end $$;

-- head of the office sends directly (draft, rejected or pending letters)
create or replace function public.send_letter(p_letter uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.letters;
begin
  select * into l from public.letters where id = p_letter for update;
  if l.id is null or l.sender_office_id <> public.my_office() then
    raise exception 'Letter not found.';
  end if;
  if not public.is_head() then
    raise exception 'Only the dean, office head or campus administrator can send letters. Submit it for approval instead.';
  end if;
  if l.status not in ('draft', 'rejected', 'pending_approval') then
    raise exception 'This letter was already sent.';
  end if;
  update public.letters set reviewed_by = auth.uid(), reviewed_at = now() where id = p_letter;
  perform public._deliver_letter(p_letter);
  perform public.log_action('letter', p_letter, 'sent');
end $$;

-- head approves (= sends) or rejects a staff letter
create or replace function public.review_letter(p_letter uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l public.letters;
begin
  select * into l from public.letters where id = p_letter for update;
  if l.id is null or l.sender_office_id <> public.my_office() or not public.is_head() then
    raise exception 'You cannot review this letter.';
  end if;
  if l.status <> 'pending_approval' then
    raise exception 'This letter is not waiting for approval.';
  end if;
  update public.letters set reviewed_by = auth.uid(), reviewed_at = now() where id = p_letter;
  if p_approve then
    perform public._deliver_letter(p_letter);
    perform public.log_action('letter', p_letter, 'approved_and_sent');
  else
    update public.letters set status = 'rejected', rejection_reason = p_reason where id = p_letter;
    perform public.log_action('letter', p_letter, 'rejected', jsonb_build_object('reason', p_reason));
  end if;
end $$;

-- mark read / unread / starred for the current user (Gmail-style)
create or replace function public.set_letter_state(p_letter uuid, p_read boolean default null, p_starred boolean default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_office uuid := public.my_office();
begin
  if not (public.office_received_letter(p_letter, v_office)
          or public.letter_sender_office(p_letter) = v_office) then
    raise exception 'Letter not found.';
  end if;
  insert into public.letter_user_state(letter_id, user_id, is_read, is_starred, read_at)
  values (p_letter, auth.uid(), coalesce(p_read, false), coalesce(p_starred, false),
          case when p_read then now() end)
  on conflict (letter_id, user_id) do update set
    is_read    = coalesce(p_read, letter_user_state.is_read),
    is_starred = coalesce(p_starred, letter_user_state.is_starred),
    read_at    = case when p_read then now() else letter_user_state.read_at end;
  if p_read then
    update public.letter_recipients set first_opened_at = coalesce(first_opened_at, now())
     where letter_id = p_letter and recipient_office_id = v_office;
  end if;
end $$;

-- campus administrator approves or rejects an announcement
create or replace function public.review_announcement(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare a public.announcements;
begin
  select * into a from public.announcements where id = p_id for update;
  if a.id is null then raise exception 'Announcement not found.'; end if;
  if not (public.is_super_admin()
          or (public.my_role() = 'campus_admin' and a.campus_id = public.my_campus())) then
    raise exception 'Only the campus administrator can approve announcements.';
  end if;
  update public.announcements set
    status = case when p_approve then 'approved'::public.approval_status else 'rejected' end,
    reviewed_by = auth.uid(), reviewed_at = now(),
    rejection_reason = case when p_approve then null else p_reason end,
    published_at = case when p_approve then now() end
  where id = p_id;
  perform public.log_action('announcement', p_id, case when p_approve then 'published' else 'rejected' end);
end $$;

-- called after a user replaces the temporary password
create or replace function public.mark_password_changed() returns void
language sql security definer set search_path = public as
$$ update public.profiles set must_change_password = false where id = auth.uid() $$;

-- numbers for the dashboard
create or replace function public.dashboard_stats() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'unread', (select count(*) from public.letter_recipients r
               join public.letters l on l.id = r.letter_id and l.status = 'sent'
               where r.recipient_office_id = public.my_office()
                 and not exists (select 1 from public.letter_user_state s
                                 where s.letter_id = r.letter_id and s.user_id = auth.uid() and s.is_read)),
    'pending_letters', case when public.is_head() then
               (select count(*) from public.letters
                where sender_office_id = public.my_office() and status = 'pending_approval') else 0 end,
    'pending_announcements', case when public.my_role() = 'campus_admin' then
               (select count(*) from public.announcements
                where campus_id = public.my_campus() and status = 'pending')
               when public.is_super_admin() then
               (select count(*) from public.announcements where status = 'pending') else 0 end,
    'received_month', (select count(*) from public.letter_recipients r
               join public.letters l on l.id = r.letter_id
               where r.recipient_office_id = public.my_office()
                 and l.sent_at >= date_trunc('month', now())),
    'sent_month', (select count(*) from public.letters
               where sender_office_id = public.my_office() and status = 'sent'
                 and sent_at >= date_trunc('month', now()))
  )
$$;

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------
alter table public.campuses          enable row level security;
alter table public.offices           enable row level security;
alter table public.profiles          enable row level security;
alter table public.letters           enable row level security;
alter table public.letter_recipients enable row level security;
alter table public.letter_user_state enable row level security;
alter table public.announcements     enable row level security;
alter table public.audit_logs        enable row level security;

-- campuses & offices: everyone signed in can read (needed to pick recipients)
create policy campuses_read on public.campuses for select to authenticated using (true);
create policy campuses_admin on public.campuses for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy offices_read on public.offices for select to authenticated using (true);
create policy offices_admin on public.offices for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- profiles: yourself, your office mates, campus admin sees the campus, super admin sees all.
-- Accounts are created/changed only through the admin-users Edge Function.
create policy profiles_read on public.profiles for select to authenticated using (
  id = auth.uid()
  or public.is_super_admin()
  or (office_id is not null and office_id = public.my_office())
  or (public.my_role() = 'campus_admin' and campus_id = public.my_campus())
);

-- letters
create policy letters_read on public.letters for select to authenticated using (
  sender_office_id = public.my_office()
  or (status = 'sent' and public.office_received_letter(id, public.my_office()))
);
create policy letters_insert on public.letters for insert to authenticated with check (
  created_by = auth.uid() and sender_office_id = public.my_office() and status = 'draft'
);
-- writers edit drafts/returned letters; heads may also polish a letter waiting for their approval
create policy letters_edit on public.letters for update to authenticated
  using (sender_office_id = public.my_office()
         and ((status in ('draft', 'rejected') and (created_by = auth.uid() or public.is_head()))
              or (status = 'pending_approval' and public.is_head())))
  with check (sender_office_id = public.my_office()
              and (status in ('draft', 'rejected')
                   or (status = 'pending_approval' and public.is_head())));
create policy letters_delete on public.letters for delete to authenticated
  using (sender_office_id = public.my_office() and status in ('draft', 'rejected')
         and (created_by = auth.uid() or public.is_head()));

-- recipients: receiving office or sending office can read; rows are written by functions
create policy recipients_read on public.letter_recipients for select to authenticated using (
  recipient_office_id = public.my_office()
  or public.letter_sender_office(letter_id) = public.my_office()
);

-- personal read/star state: only your own rows
create policy user_state_own on public.letter_user_state for select to authenticated
  using (user_id = auth.uid());

-- announcements
create policy announcements_read on public.announcements for select to authenticated using (
  (status = 'approved' and (campus_id = public.my_campus() or campus_id is null))
  or created_by = auth.uid()
  or public.is_super_admin()
  or (public.my_role() = 'campus_admin' and campus_id = public.my_campus())
);
create policy announcements_insert on public.announcements for insert to authenticated with check (
  public.my_role() in ('super_admin', 'campus_admin', 'dean', 'office_head')
);
create policy announcements_edit on public.announcements for update to authenticated
  using (created_by = auth.uid() and status in ('pending', 'rejected'))
  with check (created_by = auth.uid() and status in ('pending', 'rejected'));
create policy announcements_delete on public.announcements for delete to authenticated
  using ((created_by = auth.uid() and status <> 'approved') or public.is_super_admin()
         or (public.my_role() = 'campus_admin' and campus_id = public.my_campus()));

-- audit log: super admin only
create policy audit_read on public.audit_logs for select to authenticated
  using (public.is_super_admin());

-- Realtime: new letters and announcements appear without refreshing
alter publication supabase_realtime add table public.letter_recipients, public.announcements;
