// Flowvia — admin-users Edge Function
// Creates accounts with a temporary password, resets passwords, activates/deactivates users.
//
// Rules:
//  - super_admin  → can create campus_admin, dean, office_head, secretary, bookkeeper for any office
//  - campus_admin, dean, office_head → can create ONLY secretary / bookkeeper in THEIR OWN office
//
// Deploy:  supabase functions deploy admin-users
// (SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided automatically)

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const HEADS = ["campus_admin", "dean", "office_head"];
const STAFF = ["secretary", "bookkeeper"];
const CREATABLE_BY_SUPER = [...HEADS, ...STAFF];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

function tempPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return "Fv-" + Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // Who is calling?
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) return json({ error: "Not signed in." }, 401);

  const { data: me } = await admin.from("profiles").select("*").eq("id", userData.user.id).single();
  if (!me || !me.is_active) return json({ error: "Your account is not active." }, 403);
  const isSuper = me.role === "super_admin";
  const isHead = HEADS.includes(me.role);
  if (!isSuper && !isHead) return json({ error: "You are not allowed to manage accounts." }, 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const action = String(body.action ?? "");

  // A head may only touch secretaries/bookkeepers of their own office.
  async function canManage(targetId: string) {
    if (targetId === me.id) return null;
    const { data: t } = await admin.from("profiles").select("*").eq("id", targetId).single();
    if (!t) return null;
    if (isSuper && t.role !== "super_admin") return t;
    if (isHead && STAFF.includes(t.role) && t.office_id === me.office_id) return t;
    return null;
  }

  async function log(entityId: string, act: string, metadata: Record<string, unknown> = {}) {
    await admin.from("audit_logs").insert({ actor_id: me.id, entity_type: "user", entity_id: entityId, action: act, metadata });
  }

  if (action === "create") {
    const email = String(body.email ?? "").trim().toLowerCase();
    const fullName = String(body.full_name ?? "").trim();
    const role = String(body.role ?? "");
    let officeId = String(body.office_id ?? "");

    if (!email.includes("@") || !fullName) return json({ error: "Email and full name are required." }, 400);
    if (isSuper) {
      if (!CREATABLE_BY_SUPER.includes(role)) return json({ error: "Invalid role." }, 400);
    } else {
      if (!STAFF.includes(role)) return json({ error: "You can only add a secretary or bookkeeper." }, 403);
      officeId = me.office_id; // always their own office
    }
    if (!officeId) return json({ error: "Choose an office." }, 400);

    const { data: office } = await admin.from("offices").select("id, campus_id").eq("id", officeId).single();
    if (!office) return json({ error: "Office not found." }, 400);

    const password = tempPassword();
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: fullName },
    });
    if (createErr || !created.user) {
      return json({ error: createErr?.message?.includes("already") ? "That email already has an account." : (createErr?.message ?? "Could not create user.") }, 400);
    }

    const { error: profErr } = await admin.from("profiles").insert({
      id: created.user.id, email, full_name: fullName, role,
      office_id: office.id, campus_id: office.campus_id,
      must_change_password: true, is_active: true, created_by: me.id,
    });
    if (profErr) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: profErr.message }, 400);
    }
    await log(created.user.id, "created", { email, role, office_id: office.id });
    return json({ ok: true, user_id: created.user.id, email, temporary_password: password });
  }

  if (action === "reset_password") {
    const target = await canManage(String(body.user_id ?? ""));
    if (!target) return json({ error: "You cannot manage this account." }, 403);
    const password = tempPassword();
    const { error } = await admin.auth.admin.updateUserById(target.id, { password });
    if (error) return json({ error: error.message }, 400);
    await admin.from("profiles").update({ must_change_password: true }).eq("id", target.id);
    await log(target.id, "password_reset");
    return json({ ok: true, email: target.email, temporary_password: password });
  }

  if (action === "set_active") {
    const target = await canManage(String(body.user_id ?? ""));
    if (!target) return json({ error: "You cannot manage this account." }, 403);
    const active = Boolean(body.is_active);
    await admin.from("profiles").update({ is_active: active }).eq("id", target.id);
    // block or unblock sign-in at the auth level too
    await admin.auth.admin.updateUserById(target.id, { ban_duration: active ? "none" : "876000h" });
    await log(target.id, active ? "activated" : "deactivated");
    return json({ ok: true });
  }

  if (action === "update" && isSuper) {
    const target = await canManage(String(body.user_id ?? ""));
    if (!target) return json({ error: "You cannot manage this account." }, 403);
    const patch: Record<string, unknown> = {};
    if (body.full_name) patch.full_name = String(body.full_name);
    if (body.role && CREATABLE_BY_SUPER.includes(String(body.role))) patch.role = String(body.role);
    if (body.office_id) {
      const { data: office } = await admin.from("offices").select("id, campus_id").eq("id", String(body.office_id)).single();
      if (!office) return json({ error: "Office not found." }, 400);
      patch.office_id = office.id; patch.campus_id = office.campus_id;
    }
    await admin.from("profiles").update(patch).eq("id", target.id);
    await log(target.id, "updated", patch);
    return json({ ok: true });
  }

  return json({ error: "Unknown action." }, 400);
});
