import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

// Calls the admin-users Edge Function with the signed-in user's token.
export async function adminUsers(payload) {
  const { data, error } = await sb.functions.invoke('admin-users', { body: payload });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch (_) {}
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// Throws a readable Error when a Supabase call fails.
export function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}
