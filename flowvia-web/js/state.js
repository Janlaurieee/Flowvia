import { sb, check } from './supabase.js';
import { HEAD_ROLES } from './util.js';

// Everything the views need to know about the signed-in user.
export const state = {
  user: null,       // auth user
  profile: null,    // row from profiles
  office: null,     // the user's office
  campus: null,
  offices: [],      // all offices (for recipients and names)
  stats: { unread: 0, pending_letters: 0, pending_announcements: 0, received_month: 0, sent_month: 0 },
};

export const isSuper = () => state.profile?.role === 'super_admin';
export const isHead = () => HEAD_ROLES.includes(state.profile?.role);
export const isCampusAdmin = () => state.profile?.role === 'campus_admin';
export const hasOffice = () => !!state.profile?.office_id;
export const canAnnounce = () => isSuper() || isHead();
export const canManageStaff = () => isSuper() || isHead();
export const officeName = (id) => state.offices.find((o) => o.id === id)?.name ?? 'Unknown office';

export async function loadProfile() {
  const { data: { user } } = await sb.auth.getUser();
  state.user = user;
  if (!user) return null;
  state.profile = check(await sb.from('profiles').select('*').eq('id', user.id).maybeSingle());
  if (!state.profile) return null;
  state.offices = check(await sb.from('offices').select('id, name, code, email, campus_id').order('name'));
  state.office = state.offices.find((o) => o.id === state.profile.office_id) ?? null;
  if (state.profile.campus_id) {
    state.campus = check(await sb.from('campuses').select('*').eq('id', state.profile.campus_id).maybeSingle());
  }
  return state.profile;
}

export async function refreshStats() {
  const { data } = await sb.rpc('dashboard_stats');
  if (data) state.stats = data;
  return state.stats;
}
