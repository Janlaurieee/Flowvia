-- Removes every Flowvia table, function and type so schema.sql can be run again.
-- WARNING: this deletes all Flowvia data. Auth users are kept.
drop table if exists public.audit_logs, public.announcements, public.letter_user_state,
  public.letter_recipients, public.letter_approvals, public.letters, public.office_members,
  public.profiles, public.offices, public.campuses cascade;
drop function if exists public.current_profile, public.my_role, public.my_office, public.my_campus,
  public.is_super_admin, public.is_head, public.office_received_letter, public.letter_sender_office,
  public.log_action, public.touch_updated_at, public.announcement_defaults, public._deliver_letter,
  public.submit_letter, public.send_letter, public.review_letter, public.set_letter_state,
  public.review_announcement, public.mark_password_changed, public.dashboard_stats cascade;
drop type if exists public.app_role, public.letter_status, public.approval_status cascade;
