-- Run ONCE after schema.sql, to turn your first account into the Super Administrator.
-- 1. In Supabase: Authentication > Users > Add user > Create new user
--    (enter your email + a password, tick "Auto Confirm User").
-- 2. Change the email below to that same email, then run this file.

insert into public.campuses (name, code)
values ('ISUFST Main Campus', 'MAIN')
on conflict (code) do nothing;

insert into public.profiles (id, email, full_name, role, campus_id, must_change_password)
select u.id, u.email, 'System Administrator', 'super_admin',
       (select id from public.campuses where code = 'MAIN'), false
from auth.users u
where u.email = 'your.email@isufst.edu.ph'   -- <-- change this
on conflict (id) do update set role = 'super_admin', is_active = true;
