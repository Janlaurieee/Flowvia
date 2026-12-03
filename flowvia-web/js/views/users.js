// User accounts. Super admin: everyone. Deans / office heads / campus admin: their own staff.
import { sb, check, adminUsers } from '../supabase.js';
import { state, isSuper, officeName } from '../state.js';
import { esc, $, $$, roleLabel, initials, toast, busy, modal, confirmBox, emptyState, ROLE_LABELS } from '../util.js';
import { setPage } from '../../app.js';

const STAFF = ['secretary', 'bookkeeper'];

export async function renderUsers() {
  const sup = isSuper();
  setPage(sup ? 'User accounts' : 'My staff', `<button class="primary" id="add-user">＋ ${sup ? 'Add account' : 'Add secretary / bookkeeper'}</button>`);
  $('#add-user').onclick = () => openCreate(load);

  $('#view').innerHTML = `<div class="panel" id="users-page">
    <div class="mail-toolbar">
      <div class="search"><span>⌕</span><input id="u-search" placeholder="Search name, email or office"></div>
      ${sup ? `<select id="u-role" class="tb-select"><option value="">All roles</option>${Object.entries(ROLE_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>` : ''}
    </div>
    ${sup ? '' : `<p class="hint">You can add a secretary or bookkeeper for <b>${esc(state.office?.name ?? 'your office')}</b>. They can write letters, which you approve before they are sent.</p>`}
    <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Role</th><th>Office</th><th>Status</th><th></th></tr></thead>
    <tbody id="u-body"><tr><td colspan="5" class="loading">Loading…</td></tr></tbody></table></div></div>`;

  let rows = [];
  const draw = () => {
    const term = $('#u-search').value.toLowerCase(), role = $('#u-role')?.value;
    const shown = rows.filter((u) => (!role || u.role === role)
      && (!term || [u.full_name, u.email, officeName(u.office_id)].join(' ').toLowerCase().includes(term)));
    $('#u-body').innerHTML = shown.length ? shown.map((u) => {
      const manageable = u.id !== state.profile.id && u.role !== 'super_admin' && (sup || STAFF.includes(u.role));
      return `<tr class="${u.is_active ? '' : 'inactive'}">
        <td><div class="who"><div class="avatar sm">${esc(initials(u.full_name))}</div><div><b>${esc(u.full_name)}</b><br><small class="muted">${esc(u.email)}</small></div></div></td>
        <td>${esc(roleLabel(u.role))}</td>
        <td>${esc(u.office_id ? officeName(u.office_id) : '—')}</td>
        <td>${!u.is_active ? '<span class="chip rejected">Deactivated</span>' : u.must_change_password ? '<span class="chip pending_approval">Temporary password</span>' : '<span class="chip seen">Active</span>'}</td>
        <td class="right">${manageable ? `
          ${sup ? `<button class="text-button small" data-act="edit" data-id="${u.id}">Edit</button>` : ''}
          <button class="text-button small" data-act="reset" data-id="${u.id}">Reset password</button>
          <button class="text-button small ${u.is_active ? 'danger-text' : ''}" data-act="toggle" data-id="${u.id}">${u.is_active ? 'Deactivate' : 'Activate'}</button>` : ''}</td></tr>`;
    }).join('') : `<tr><td colspan="5">${emptyState('☺', 'No accounts found', sup ? 'Add the first account for an office.' : 'Add your secretary or bookkeeper.')}</td></tr>`;
  };

  async function load() {
    let q = sb.from('profiles').select('*').order('full_name');
    if (!sup) q = q.eq('office_id', state.profile.office_id);
    rows = check(await q);
    draw();
  }

  $('#u-search').oninput = draw;
  if ($('#u-role')) $('#u-role').onchange = draw;
  $('#users-page').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const u = rows.find((x) => x.id === b.dataset.id);
    if (b.dataset.act === 'reset') await busy(b, async () => {
      if (!(await confirmBox('Reset password?', `${u.full_name} will get a new temporary password and must change it at the next sign-in.`, 'Reset password'))) return;
      const r = await adminUsers({ action: 'reset_password', user_id: u.id });
      showPassword(r.email, r.temporary_password, 'Password reset');
      await load();
    })();
    if (b.dataset.act === 'toggle') await busy(b, async () => {
      const off = u.is_active;
      if (!(await confirmBox(off ? 'Deactivate account?' : 'Activate account?',
        off ? `${u.full_name} will no longer be able to sign in. Letters already sent stay in the system.` : `${u.full_name} will be able to sign in again.`,
        off ? 'Deactivate' : 'Activate', off))) return;
      await adminUsers({ action: 'set_active', user_id: u.id, is_active: !off });
      toast(off ? 'Account deactivated.' : 'Account activated.'); await load();
    })();
    if (b.dataset.act === 'edit') openEdit(u, load);
  });

  await load();
}

function officeOptions(selected) {
  return state.offices.map((o) => `<option value="${o.id}" ${o.id === selected ? 'selected' : ''}>${esc(o.name)}</option>`).join('');
}

function openCreate(onDone) {
  const sup = isSuper();
  const roles = sup ? ['campus_admin', 'dean', 'office_head', 'secretary', 'bookkeeper'] : STAFF;
  if (sup && !state.offices.length) { toast('Create an office first (Campuses & offices).', 'err'); return; }
  const m = modal(sup ? 'Add account' : 'Add secretary or bookkeeper', `
    <p class="muted small">Only emails added here can sign in to Flowvia. A temporary password is created — the user must change it the first time they sign in.</p>
    <label class="field">Official email<input id="n-email" type="email" placeholder="registrar@isufst.edu.ph"></label>
    <label class="field">Full name<input id="n-name" placeholder="Juan Dela Cruz"></label>
    <label class="field">Role<select id="n-role">${roles.map((r) => `<option value="${r}">${roleLabel(r)}</option>`).join('')}</select></label>
    ${sup ? `<label class="field">Office<select id="n-office">${officeOptions()}</select></label>`
          : `<p class="muted small">Office: <b>${esc(state.office?.name ?? '')}</b></p>`}
    <div class="modal-actions"><button class="secondary" data-close>Cancel</button><button class="primary" id="n-save">Create account</button></div>`);
  $('#n-save', m.el).onclick = busy($('#n-save', m.el), async () => {
    const email = $('#n-email', m.el).value.trim(), full_name = $('#n-name', m.el).value.trim();
    if (!email || !full_name) throw new Error('Email and full name are required.');
    const r = await adminUsers({ action: 'create', email, full_name, role: $('#n-role', m.el).value,
      office_id: sup ? $('#n-office', m.el).value : state.profile.office_id });
    m.close();
    showPassword(r.email, r.temporary_password, 'Account created');
    onDone();
  });
}

function openEdit(u, onDone) {
  const m = modal('Edit account', `
    <label class="field">Full name<input id="e-name" value="${esc(u.full_name)}"></label>
    <label class="field">Role<select id="e-role">${['campus_admin', 'dean', 'office_head', 'secretary', 'bookkeeper']
      .map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${roleLabel(r)}</option>`).join('')}</select></label>
    <label class="field">Office<select id="e-office">${officeOptions(u.office_id)}</select></label>
    <div class="modal-actions"><button class="secondary" data-close>Cancel</button><button class="primary" id="e-save">Save</button></div>`);
  $('#e-save', m.el).onclick = busy($('#e-save', m.el), async () => {
    await adminUsers({ action: 'update', user_id: u.id, full_name: $('#e-name', m.el).value.trim(),
      role: $('#e-role', m.el).value, office_id: $('#e-office', m.el).value });
    m.close(); toast('Account updated.'); onDone();
  });
}

function showPassword(email, pw, title) {
  const m = modal(title, `
    <p>Give these sign-in details to the user. The password is shown <b>only once</b>.</p>
    <div class="cred"><div><small>Email</small><b>${esc(email)}</b></div><div><small>Temporary password</small><b id="tmp-pw">${esc(pw)}</b></div></div>
    <p class="muted small">They will be asked to choose their own password right after signing in.</p>
    <div class="modal-actions"><button class="secondary" id="copy-pw">Copy details</button><button class="primary" data-close>Done</button></div>`);
  $('#copy-pw', m.el).onclick = async () => {
    try { await navigator.clipboard.writeText(`Flowvia sign-in\nEmail: ${email}\nTemporary password: ${pw}`); toast('Copied.'); }
    catch { toast('Could not copy — please write it down.', 'err'); }
  };
}
