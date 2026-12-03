import { sb } from '../supabase.js';
import { state } from '../state.js';
import { esc, $, roleLabel, initials, toast, busy } from '../util.js';
import { setPage } from '../../app.js';

export async function renderSettings() {
  const p = state.profile;
  setPage('Settings');
  $('#view').innerHTML = `
  <div class="settings-grid">
    <div class="panel pad">
      <h2>My account</h2>
      <div class="who big"><div class="avatar">${esc(initials(p.full_name))}</div>
        <div><b>${esc(p.full_name)}</b><br><span class="muted">${esc(p.email)}</span></div></div>
      <dl class="kv"><dt>Role</dt><dd>${esc(roleLabel(p.role))}</dd>
        <dt>Office</dt><dd>${esc(state.office?.name ?? '—')}</dd>
        <dt>Campus</dt><dd>${esc(state.campus?.name ?? '—')}</dd></dl>
      <p class="muted small">To change your name, role or office, contact the Super Administrator.</p>
    </div>
    <form class="panel pad" id="pw-form">
      <h2>Change password</h2>
      <label class="field">New password<input type="password" id="s-pw1" minlength="8" autocomplete="new-password" required></label>
      <label class="field">Confirm new password<input type="password" id="s-pw2" minlength="8" autocomplete="new-password" required></label>
      <button class="primary" id="s-save">Update password</button>
    </form>
  </div>`;
  $('#pw-form').onsubmit = (e) => e.preventDefault();
  $('#s-save').onclick = busy($('#s-save'), async () => {
    const a = $('#s-pw1').value, b = $('#s-pw2').value;
    if (a.length < 8) throw new Error('Password must be at least 8 characters.');
    if (!/[a-z]/i.test(a) || !/\d/.test(a)) throw new Error('Use both letters and numbers.');
    if (a !== b) throw new Error('The two passwords do not match.');
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) throw new Error(error.message);
    $('#s-pw1').value = $('#s-pw2').value = '';
    toast('Password updated.');
  });
}
